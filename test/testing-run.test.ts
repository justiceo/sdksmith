import { describe, expect, it, onTestFinished } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { z } from "zod";
import { loadOpenApiDocument } from "../src/loader.js";
import { type RunOptions, runTests, type TestCase, type TestRun } from "../src/testing/index.js";
import { generated } from "./generated.js";
import { close, listen } from "./ports.js";

function fixture(name: string) {
  return resolve("test/testing-fixtures", `${name}.yaml`);
}

interface Received {
  method: string;
  url: string;
  headers: Headers;
  body: string;
}

/** Runs against a handler, and returns what it received as well. */
async function run(
  options: RunOptions,
  respond: (received: Received) => Response | Promise<Response> = () => Response.json({ ok: true }),
) {
  const received: Received[] = [];
  const result = await runTests({
    fetch: async (request) => {
      const { pathname, search } = new URL(request.url);
      const item = {
        method: request.method,
        url: pathname + search,
        headers: request.headers,
        body: await request.text(),
      };
      received.push(item);
      return respond(item);
    },
    ...options,
  });
  return { ...result, received };
}

function errors({ results }: Pick<TestRun, "results">) {
  return Object.fromEntries(
    results.map(({ operationId, status, error }) => [operationId, error ? `${status}: ${error}` : status]),
  );
}

function single(test: Partial<TestCase>) {
  return [{ tests: [{ name: "a", endpoint: "/", ...test }] }];
}

function document(operation: Record<string, unknown>, components: Record<string, unknown> = {}) {
  return {
    openapi: "3.0.3",
    info: { title: "Shop", version: "1" },
    components,
    paths: { "/a": { get: { operationId: "a", ...operation } } },
  };
}

function json(schema: unknown) {
  return { description: "OK", content: { "application/json": { schema } } };
}

describe("requests", () => {
  it("carry what links take from earlier responses and requests", async () => {
    const { received, passed } = await run({ input: fixture("links-body-target") }, ({ method }) =>
      Response.json({ id: "C-1", name: "example.ng", status: "ok" }, { status: method === "POST" ? 201 : 200 }),
    );

    expect(passed).toBe(true);
    expect(received.map(({ method, url, body }) => [method, url, body && JSON.parse(body)])).toEqual([
      ["POST", "/contacts", { id: "C-1", name: "Ada" }],
      ["POST", "/domains", { name: "example.ng", registrant: "C-1" }],
      ["GET", "/domains/example.ng", ""],
    ]);
  });

  it("fail when a link has no value to give", async () => {
    const result = await run({ input: fixture("links-extra") }, ({ method }) =>
      Response.json({ orderId: "o-1" }, { status: method === "POST" ? 201 : 200, headers: { "x-trace-id": "t-1" } }),
    );

    expect(errors(result)).toEqual({
      createOrder3: expect.stringContaining("passed"),
      getReceipt: expect.stringContaining("link expression '$request.header.X-Session-Id' has no value"),
    });
  });

  it("have fresh values, the same for each attempt and for links", async () => {
    const respond = ({ method }: Received) => Response.json({ ok: true }, { status: method === "POST" ? 201 : 200 });
    const first = await run({ input: fixture("generators") }, respond);
    const second = await run({ input: fixture("generators") }, respond);
    const bodies = [first, second].map(({ received }) => received.map(({ body }) => JSON.parse(body)));

    expect(bodies[0]![0].id).toMatch(/^[\da-f-]{36}$/);
    expect(bodies[0]![0].id).not.toBe(bodies[1]![0].id);
    expect(bodies[0]![1].product.domainName).toMatch(/^[\da-f]{8}$/);
    const { received } = await run({
      suites: single({ request: { body: { id: "{{uuid}}" } }, generate: {}, repeat: 2 }),
    });
    expect(new Set(received.map(({ body }) => body)).size).toBe(1);
    // Nothing is replaced in a suite that did not ask for it.
    const literal = await run({ suites: single({ request: { method: "POST", body: "{{uuid}}" } }) });
    expect(literal.received[0]!.body).toBe("{{uuid}}");
  });

  it("carry the credentials of the auth hook a case names", async () => {
    const auth = {
      session: {
        valid: () => ({ headers: { authorization: "Bearer good" }, query: { key: "k" }, cookies: { session: "s" } }),
        expired: async () => ({ headers: { authorization: "Bearer old" } }),
      },
    };
    const hooks = { attachPaymentToken: { beforeSend: () => undefined }, recordCharge: { postTest: () => undefined } };
    const { received } = await run({ input: fixture("hooks-and-auth"), auth, hooks });
    const sent = received
      .map(({ url, headers }) => [url, headers.get("authorization"), headers.get("cookie")])
      .sort(([left], [right]) => left!.localeCompare(right!));

    expect(sent).toEqual([
      ["/charge", null, null],
      ["/profile", "Bearer old", null],
      ["/profile?key=k", "Bearer good", "session=s"],
      ["/public", null, null],
    ]);
  });

  it("send credentials only to the API", async () => {
    const auth = { key: () => ({ headers: { "x-key": "secret" } }) };
    const suites = single({ endpoint: "https://elsewhere.test/", auth: { key: "valid" } });
    const { received, results } = await run({ suites, auth, baseUrl: "http://api.test" });

    expect(received).toEqual([]);
    expect(results[0]!.error).toContain("auth is only sent to http://api.test");
  });

  it("follow redirects, and tell another origin nothing about the sender", async () => {
    const seen: { url?: string; method?: string; headers: http.IncomingHttpHeaders }[] = [];
    const elsewhere = http.createServer(({ url, method, headers }, response) => {
      seen.push({ url, method, headers });
      response.setHeader("set-cookie", "foreign=1");
      response.end("{}");
    });
    const elsewhereUrl = await listen(elsewhere);
    onTestFinished(() => close(elsewhere));
    const api = http.createServer(({ url, method, headers }, response) => {
      seen.push({ url, method, headers });
      const location = { "/start": "/next", "/next": `${elsewhereUrl}/end` }[url!];
      response.writeHead(location ? 302 : 200, location ? { location } : {}).end();
    });
    const baseUrl = await listen(api);
    onTestFinished(() => close(api));
    const auth = { key: () => ({ headers: { "x-api-key": "secret", authorization: "Bearer secret" } }) };
    const tests: TestCase[] = [
      { name: "a", endpoint: "/start", request: { method: "POST", body: { a: 1 } }, auth: { key: "valid" } },
      { name: "b", endpoint: "/other", request: { credentials: "include" }, dependsOn: ["a"] },
      { name: "c", endpoint: "/start", dependsOn: ["b"], response: { status: 302 } },
    ];
    const { passed, results } = await runTests({ suites: [{ tests }], auth, baseUrl });

    expect([passed, results.at(-1)!.response!.headers.location]).toEqual([true, "/next"]);
    const [first, second, third] = seen;
    expect([first, second, third].map((item) => `${item!.method} ${item!.url}`)).toEqual([
      "POST /start",
      "GET /next",
      "GET /end",
    ]);
    expect(second!.headers["x-api-key"]).toBe("secret");
    expect(JSON.stringify(third)).not.toContain("secret");
    expect([seen.length, seen.some(({ headers }) => headers.cookie !== undefined)]).toEqual([5, false]);
  });

  it("send back the cookies the server set, as a browser would", async () => {
    const tests: TestCase[] = [
      { name: "login", endpoint: "/login" },
      { name: "me", endpoint: "/me", dependsOn: ["login"], request: { credentials: "include" } },
    ];
    const headers: [string, string][] = [
      ["set-cookie", "a=1; Path=/; HttpOnly"],
      ["set-cookie", "b=2; Expires=Wed, 01 Jan 2300 00:00:00 GMT"],
      ["set-cookie", "old=3; Max-Age=0"],
    ];
    const { received } = await run({ suites: [{ tests }] }, () => new Response("", { headers }));

    expect(received[1]!.headers.get("cookie")).toBe("a=1; b=2");
  });

  it("go through beforeSend last, which may change or replace them", async () => {
    const { received } = await run({
      suites: single({
        request: { method: "POST", body: { a: 1 } },
        beforeSend: (request) => ({ ...request, url: "/changed", data: { ...(request.data as object), b: 2 } }),
      }),
    });

    expect([received[0]!.url, received[0]!.body]).toEqual(["/changed", '{"a":1,"b":2}']);
  });

  it("keep the path of the base URL", async () => {
    const { received } = await run({ suites: single({ endpoint: "/pets?x=1" }), baseUrl: "http://api.test/v2/" });

    expect(received[0]!.url).toBe("/v2/pets?x=1");
  });
});

describe("responses", () => {
  const check = async (response: TestCase["response"], actual: Response) => {
    const { results } = await run({ suites: single({ response }) }, () => actual);
    return results[0]!.error ?? "passed";
  };

  it("must have the expected status, and any 2xx without one", async () => {
    expect(await check(undefined, new Response(null, { status: 204 }))).toBe("passed");
    expect(await check(undefined, Response.json({ message: "boom" }, { status: 500 }))).toBe(
      "expected status 2XX, got 500 (boom)",
    );
    expect(await check({ status: "4XX" }, new Response("", { status: 404 }))).toBe("passed");
    expect(await check({ status: 200 }, new Response("", { status: 201 }))).toBe("expected status 200, got 201");
  });

  it("must have the expected headers", async () => {
    const actual = () => new Response("", { headers: { "x-a": "1" } });

    expect(await check({ headers: { "X-A": "1" } }, actual())).toBe("passed");
    expect(await check({ headers: { "X-A": true } }, actual())).toBe("passed");
    expect(await check({ headers: { "X-B": true } }, actual())).toBe("expected header X-B to be present, got none");
    expect(await check({ headers: { "X-A": "2" } }, actual())).toBe('expected header X-A "2", got "1"');
  });

  it("must have the expected fields, and may have others", async () => {
    const expected = { json: { id: 1, tags: ["a"], owner: { name: "x", age: 2 } } };

    expect(await check(expected, Response.json({ owner: { age: 2, name: "x" }, tags: ["a"], id: 1, more: true }))).toBe(
      "passed",
    );
    expect(await check(expected, Response.json({ id: 2, tags: ["a"], owner: { name: "x", age: 2 } }))).toBe(
      "expected id to be 1, got 2",
    );
    expect(await check(expected, new Response(""))).toBe("expected a JSON object, got null");
  });

  it("are checked with a Zod schema or a JSON Schema", async () => {
    expect(await check({ schema: z.object({ id: z.number() }) }, Response.json({ id: "1" }))).toContain("body/id: ");
    const schema = {
      type: "object",
      properties: { id: { type: "number", minimum: 5, exclusiveMinimum: true, nullable: true } },
    };
    expect(await check({ schema }, Response.json({ id: 5 }))).toBe("body/id: must be > 5");
    expect(await check({ schema }, Response.json({ id: null }))).toBe("passed");
    expect(await check({ schema: false }, Response.json({}))).toBe("body: boolean schema is false");
    expect(await check({ schema: { type: "bogus" } }, Response.json({}))).toContain("Invalid schema");
  });

  it("are checked with the document's schema, however deep it refers to itself", async () => {
    const schema = { $ref: "#/components/schemas/Node" };
    const node = { type: "object", required: ["id"], properties: { id: { type: "integer" }, child: schema } };
    const options = { document: document({ responses: { "200": json(schema) } }, { schemas: { Node: node } }) };

    expect((await run(options, () => Response.json({ id: 1, child: { id: 2 } }))).passed).toBe(true);
    const failed = await run(options, () => Response.json({ id: 1, child: { id: "2" } }));
    expect(failed.results[0]!.error).toBe("body/child/id: must be integer");
  });

  it("must have a documented content type", async () => {
    const options = { document: document({ responses: { "200": json({}) } }) };
    const { results } = await run(options, () => new Response("<p>", { headers: { "content-type": "text/html" } }));

    expect(results[0]!.error).toBe("Content-Type text/html is not documented (application/json)");
  });

  it("do not pass for an error that only the default response documents", async () => {
    const options = { document: document({ responses: { default: json({ type: "object" }) } }) };

    expect((await run(options, () => Response.json({}))).passed).toBe(true);
    expect((await run(options, () => Response.json({}, { status: 500 }))).passed).toBe(false);
  });

  it("are checked with generated schemas, when they are given", async () => {
    const schema = {
      type: "object",
      required: ["id"],
      properties: { id: { type: "integer" } },
      "x-validations": [{ rule: "self.id > 0", message: "id must be positive" }],
    };
    const spec = document({ responses: { "200": json(schema) } });
    const module = await generated(spec, { outputMode: "multiFile", includeServer: true }, "api/server.ts");
    const respond = () => Response.json({ id: -1 });

    const raw = await run({ document: spec }, respond);
    expect([raw.passed, raw.diagnostics[0]!.code]).toEqual([true, "testing.uncheckedRules"]);
    const checked = await run({ document: spec, operations: async () => module.serverOperations }, respond);
    expect(checked.results[0]!.error).toContain("id must be positive");
    expect(checked.diagnostics).toEqual([]);
    await expect(run({ document: spec, operations: {} })).rejects.toThrow("test.operations does not have GET /a");
  });
});

describe("a run", () => {
  it("tests a generated server in this process", async () => {
    const input = fixture("links");
    const { loadOpenApiDocument } = await import("../src/loader.js");
    const module = await generated(
      await loadOpenApiDocument(input),
      { outputMode: "multiFile", includeServer: true },
      "api/server.ts",
    );
    const server = module.createServer();
    server.route.createOrder(() => ({ orderId: "order-123" }));
    server.route.getOrder(({ params }: { params: { orderId: string } }) => ({ ...params, status: "paid" }));
    const result = await runTests({ input, fetch: server.fetch, operations: module.serverOperations });

    expect(errors(result)).toEqual({ createOrder: "passed", getOrder: "passed" });
    expect(result.results[1]!.request!.url).toBe("/orders/order-123");
    expect(result.coverage!.map(({ operationId, status }) => [operationId, status])).toEqual([
      ["createOrder", "passed"],
      ["getOrder", "passed"],
    ]);
  });

  it("passes over what was skipped on purpose, and what depends on it", async () => {
    const tests: TestCase[] = [
      { name: "a", endpoint: "/" },
      { name: "b", endpoint: "/", skip: true, skipReason: "later" },
      { name: "c", endpoint: "/", dependsOn: ["b"] },
      { name: "d", endpoint: "/", dependsOn: ["c"] },
    ];
    const result = await run({ suites: [{ tests }] });

    expect(result.passed).toBe(true);
    expect(errors(result)).toEqual({
      a: "passed",
      b: "skipped: later",
      c: "skipped: depends on b, which was skipped",
      d: "skipped: depends on c, which was skipped",
    });
  });

  it("fails when a case could not run", async () => {
    const tests: TestCase[] = [
      { name: "a", endpoint: "/fail" },
      { name: "b", endpoint: "/", dependsOn: ["a"] },
      { name: "c", endpoint: "/", dependsOn: ["nobody"] },
    ];
    const result = await run(
      { suites: [{ tests }] },
      ({ url }) => new Response("", { status: url === "/fail" ? 500 : 200 }),
    );

    expect(result.passed).toBe(false);
    expect(result.received).toHaveLength(1);
    expect(result.summary).toMatchObject({ failed: 1, "failed-precondition": 2, total: 3 });
  });

  it("fails when nothing could run for want of input", async () => {
    const result = await run({ document: document({ security: [{ key: [] }], responses: { "200": json({}) } }) });

    expect(result.passed).toBe(false);
    expect(result.diagnostics.map(({ code }) => code)).toEqual(["testing.nothingRan"]);
  });

  it("keeps teardown when setup fails, and leaves out the rest", async () => {
    const suites = [
      {
        setup: [{ name: "up", endpoint: "/fail" }],
        tests: [{ name: "main", endpoint: "/main" }],
        teardown: [{ name: "down", endpoint: "/down" }],
      },
    ];
    const result = await run({ suites }, ({ url }) => new Response("", { status: url === "/fail" ? 500 : 200 }));

    expect(result.received.map(({ url }) => url)).toEqual(["/fail", "/down"]);
    expect(errors(result)).toMatchObject({ main: "failed-precondition: setup did not pass", down: "passed" });
  });

  it("fails when a setup case lacks what it needs, and leaves out the rest", async () => {
    const setup = [{ name: "seed", endpoint: "/seed", beforeSend: "nope" }];
    const tests = [{ name: "a", endpoint: "/a" }];
    const { passed, received, ...result } = await run({ suites: [{ setup, tests }] });

    expect([passed, received]).toEqual([false, []]);
    expect(errors(result)).toEqual({
      seed: "skipped: no beforeSend in the hook 'nope'",
      a: "failed-precondition: setup did not pass",
    });
    const onPurpose = [{ name: "seed", endpoint: "/seed", skip: true }];
    expect((await run({ suites: [{ setup: onPurpose, tests }] })).passed).toBe(true);
  });

  it("repeats in turn, bombards at once, and links to the first attempt", async () => {
    let active = 0;
    let most = 0;
    let count = 0;
    const tests: TestCase[] = [
      { name: "a", endpoint: "/a", repeat: 1, bombard: 2 },
      {
        name: "b",
        endpoint: "/{n}",
        links: [{ from: "a", value: "$response.body#/n", in: "path", name: "n" }],
        dependsOn: ["a"],
      },
    ];
    const { received, results } = await run({ suites: [{ tests }] }, async () => {
      active++;
      most = Math.max(most, active);
      const n = ++count;
      // The first attempt is the last of its round to finish.
      await Bun.sleep(n === 1 ? 30 : 5);
      active--;
      return Response.json({ n });
    });

    expect(most).toBe(3);
    expect(results.map(({ operationId, attempt }) => `${operationId}${attempt}`)).toEqual([
      "a0",
      "a1",
      "a2",
      "a3",
      "a4",
      "a5",
      "b0",
    ]);
    expect(received.at(-1)!.url).toBe("/1");
  });

  it("gives hooks the results so far, and keeps what postTest stores", async () => {
    const seen: unknown[] = [];
    const tests: TestCase[] = [
      {
        name: "a",
        endpoint: "/",
        postTest: (response, state) => {
          state.token = (response.data as { ok: boolean }).ok;
        },
      },
      {
        name: "b",
        endpoint: "/",
        dependsOn: ["a"],
        beforeSend: (_request, state) => {
          seen.push(state.token, state.completedCases.a!.response!.data);
          state.token = "changed in a copy";
        },
        postTest: (_response, state) => void seen.push(state.token),
      },
    ];
    await run({ suites: [{ tests }] });

    expect(seen).toEqual([true, { ok: true }, true]);
  });

  it("times out a handler that never answers", async () => {
    const { results } = await run({ suites: single({ timeout: 30 }) }, () => new Promise(() => undefined));

    expect(results[0]).toMatchObject({ status: "failed", timedOut: true, error: "no complete response within 30ms" });
  });

  it("times out a body that never ends, and refuses an event stream", async () => {
    const endless = () => new ReadableStream({ start: (controller) => controller.enqueue(new Uint8Array([32])) });
    const slow = await run({ suites: single({ timeout: 30 }) }, () => new Response(endless()));
    expect(slow.results[0]!.timedOut).toBe(true);
    const headers = { "content-type": "text/event-stream" };
    const stream = await run({ suites: single({}) }, () => new Response(endless(), { headers }));
    expect(stream.results[0]!.error).toContain("is an event stream");
  });

  it("stops when asked, but still tears down", async () => {
    const controller = new AbortController();
    const suites = [
      {
        tests: [
          { name: "a", endpoint: "/a" },
          { name: "b", endpoint: "/b", dependsOn: ["a"] },
        ],
        teardown: [{ name: "down", endpoint: "/down" }],
      },
    ];
    const result = await run({ suites, signal: controller.signal }, ({ url }) => {
      if (url === "/a") {
        controller.abort();
        return new Promise(() => undefined);
      }
      return new Response("");
    });

    expect([result.passed, result.interrupted]).toEqual([false, true]);
    expect(errors(result)).toMatchObject({
      a: "cancelled: the run was stopped",
      b: "cancelled: the run was stopped",
      down: "passed",
    });
  });

  it("limits its own rate", async () => {
    const startedAt = Date.now();
    await run({ suites: single({ bombard: 7 }), rps: 4 });

    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(900);
  });

  it("survives a reporter that throws, and reports it", async () => {
    const reporter = {
      onResult: () => {
        throw new Error("no paper");
      },
    };
    const result = await run({ suites: single({}), reporter });

    expect([result.passed, result.diagnostics[0]!.message]).toEqual([false, "The reporter failed: no paper"]);
  });

  it("writes a snapshot without secrets, from which failures can run again", async () => {
    const directory = await mkdtemp(join(tmpdir(), "sdksmith-snapshot-"));
    onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const snapshotFile = join(directory, "nested", "snapshot.json");
    const tests: TestCase[] = [
      { name: "good", endpoint: "/good?x=1", request: { headers: { authorization: "Bearer secret-1" } } },
      { name: "bad", endpoint: "/bad" },
    ];
    const respond = ({ url }: Received) => Response.json({ url }, { status: url === "/bad" ? 500 : 200 });
    await run({ suites: [{ tests }], snapshotFile }, respond);
    const text = await readFile(snapshotFile, "utf8");

    expect(text).not.toContain("secret-1");
    expect(JSON.parse(text).cases).toMatchObject([
      { name: "good", status: "pass", request: { url: "/good?x=1" }, response: { data: { url: "/good?x=1" } } },
      { name: "bad", status: "fail", error: "expected status 2XX, got 500" },
    ]);
    const again = await run({ suites: [{ tests }], snapshotFile, filter: "failures" }, respond);
    expect(again.received.map(({ url }) => url)).toEqual(["/bad"]);
  });

  it("counts a failed example in coverage even when another passed", async () => {
    const input = fixture("validation-matrix");
    const { coverage } = await run({ input }, ({ body }) =>
      Response.json({}, { status: JSON.parse(body).domainName ? 201 : 500 }),
    );

    expect(coverage).toMatchObject([{ operationId: "register", status: "failed", total: 3 }]);
  });

  it("credits a suite with the operations it calls, preferring literal paths", async () => {
    const paths = Object.fromEntries(
      ["/pets/{id}", "/pets/mine", "/other"].map((path) => [
        path,
        { get: { operationId: path, responses: { "200": json({}) } } },
      ]),
    );
    const spec = { ...document({}), paths };
    const suites = single({ endpoint: "/pets/mine" });
    const { coverage } = await run({ document: spec, suites, generateCases: false });

    expect(coverage!.map(({ operationId, status }) => [operationId, status])).toEqual([
      ["/pets/{id}", "uncovered"],
      ["/pets/mine", "covered-by-suite"],
      ["/other", "uncovered"],
    ]);
  });
});

describe("auth cases", () => {
  const login = { token: { type: "http", scheme: "bearer" }, key: { type: "apiKey", in: "header", name: "X-Key" } };
  const negativeTests = { enabled: true };

  it("pass on a generated server that enforces its document, and fail on one that does not", async () => {
    const api = await generated(await loadOpenApiDocument("test/fixtures/secured/openapi.yaml"), {
      includeServer: true,
    });
    const tokens: Record<string, string[]> = { all: ["items.read", "items.write"], none: [] };
    const { accept, reject, skip } = api;
    const security = {
      bearer: ({ credential = "" }) =>
        credential ? (tokens[credential] ? accept({}, tokens[credential]) : reject(401)) : skip(),
      session: ({ credential = "" }) => (credential ? reject(401) : skip()),
      signature: ({ credential = "" }) => (credential === "signed" ? accept({}) : reject(401)),
    };
    const bearer = (token: string) => () => ({ headers: { authorization: `Bearer ${token}` } });
    const options = {
      input: "test/fixtures/secured/openapi.yaml",
      synthesizeExamples: true,
      negativeTests,
      auth: {
        bearer: { valid: bearer("all"), insufficientScope: bearer("none") },
        signature: () => ({ headers: { "x-signature": "signed" } }),
      },
    };
    const refusals = async (serverOptions: object) => {
      const target = api.createServer({ mock: true, ...serverOptions });
      const { results } = await runTests({ ...options, fetch: (request) => target.fetch(request) });
      return results
        .filter(({ operationId }) => operationId.includes("__negative-auth-"))
        .map(({ operationId, status }) => `${operationId.replace("+__negative-auth", "")} ${status}`);
    };
    const expected = [
      "itemGet-missing",
      "itemGet-invalid-bearer",
      "itemGet-scope-bearer",
      "itemGet-invalid-session",
      "itemCreate-missing",
      "itemCreate-invalid-bearer",
      "itemCreate-scope-bearer",
      "paymentHook-missing",
      "paymentHook-invalid-signature",
    ];

    expect(await refusals({ security })).toEqual(expected.map((id) => `${id} passed`));
    expect(await refusals({ security: false })).toEqual(expected.map((id) => `${id} failed`));
  });

  it("send nothing that carries a credential, and run no hook of the valid case", async () => {
    const operation = {
      security: [{ token: [] }, { key: [] }],
      parameters: [
        { name: "x-key", in: "header", schema: { type: "string" }, example: "declared" },
        { name: "x-trace", in: "header", schema: { type: "string" }, example: "t" },
      ],
      "x-spectest": { beforeSend: "sign", postTest: "read", phase: "setup" },
      responses: { "200": { description: "" } },
    };
    const sign = {
      beforeSend: ({ headers }: { headers: Record<string, string> }) => {
        headers["x-key"] = "s";
      },
    };
    const read = {
      postTest: ({ status }: { status: number }) => {
        if (status !== 200) {
          throw new Error("refused");
        }
      },
    };
    const { results, received } = await run(
      {
        document: document(operation, { securitySchemes: login }),
        auth: { token: () => ({ headers: { authorization: "Bearer good" } }) },
        hooks: { sign, read },
        negativeTests,
      },
      ({ headers }) => new Response(null, { status: headers.get("authorization") === "Bearer good" ? 200 : 401 }),
    );
    const sent = received.map(({ headers }) => ["authorization", "x-key", "x-trace"].map((name) => headers.get(name)));

    expect(results.map(({ status }) => status)).toEqual(["passed", "passed", "passed", "passed"]);
    expect(sent[0]).toEqual(["Bearer good", "s", "t"]);
    expect(sent.slice(1).sort()).toEqual(
      [
        [null, null, "t"],
        ["Bearer invalid", null, "t"],
        [null, "invalid", "t"],
      ].sort(),
    );
  });

  it("follow the links of the valid case, and expect the documented refusal", async () => {
    const security = [{ token: [] }];
    const refused = {
      description: "",
      content: {
        "application/json": {
          schema: { type: "object", required: ["error"], properties: { error: { type: "string" } } },
        },
      },
    };
    const links = { get: { operationId: "get", parameters: { id: "$response.body#/id" } } };
    const parameters = [{ name: "id", in: "path", required: true, schema: { type: "string" } }];
    const api = {
      openapi: "3.1.0",
      info: { title: "Shop", version: "1" },
      paths: {
        "/a": { post: { operationId: "create", responses: { "201": { description: "", links } } } },
        "/a/{id}": {
          get: { operationId: "get", security, parameters, responses: { "200": { description: "" }, "4XX": refused } },
        },
      },
      components: { securitySchemes: login },
    };
    const auth = { token: () => ({ headers: { authorization: "Bearer good" } }) };
    const respond = (body: object) => (request: Received) =>
      request.method === "POST"
        ? Response.json({ id: "7" }, { status: 201 })
        : request.headers.get("authorization") === "Bearer good"
          ? new Response(null, { status: 200 })
          : Response.json(body, { status: 401 });

    const good = await run({ document: api, auth, negativeTests }, respond({ error: "no" }));
    expect(good.passed).toBe(true);
    expect(good.received.map(({ url }) => url)).toEqual(["/a", "/a/7", "/a/7", "/a/7"]);
    const bad = await run({ document: api, auth, negativeTests }, respond({ message: "no" }));
    expect(bad.summary).toMatchObject({ passed: 2, failed: 2 });
  });

  it("do not make a run pass in which nothing else could run", async () => {
    const operation = { security: [{ token: [] }], responses: { "200": { description: "" } } };
    const result = await run(
      { document: document(operation, { securitySchemes: login }), negativeTests },
      () => new Response(null, { status: 401 }),
    );
    expect(result.summary).toMatchObject({ passed: 2, skipped: 1 });
    expect(result.passed).toBe(false);
    expect(result.diagnostics.map(({ code }) => code)).toContain("testing.nothingRan");
  });
});
