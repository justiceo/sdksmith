import { describe, expect, it, onTestFinished } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { delay, focus, setup } from "../src/testing/helpers.js";
import { planTests, type RunOptions, runTests, type TestCase } from "../src/testing/index.js";

function fixture(name: string) {
  return resolve("test/testing-fixtures", `${name}.yaml`);
}

const ok = { "200": { description: "OK" } };

function document(paths: Record<string, unknown>, rest: Record<string, unknown> = {}) {
  return { openapi: "3.1.0", info: { title: "Shop", version: "1" }, paths, ...rest };
}

async function plan(options: RunOptions) {
  const { tests, diagnostics } = await planTests(options);
  return { tests, diagnostics, ids: tests.map(({ operationId }) => operationId), of: byId(tests) };
}

function byId<T extends { operationId: string }>(tests: T[]) {
  return (id: string): T => {
    const found = tests.find(({ operationId }) => operationId === id);
    if (!found) {
      throw new Error(`${id} is not among ${tests.map(({ operationId }) => operationId).join(", ")}`);
    }
    return found;
  };
}

describe("cases from a document", () => {
  it("have one for each named example, with the response of that name", async () => {
    const { ids } = await plan({ input: fixture("validation-matrix") });

    expect(ids).toEqual(["register+success", "register+missingDomainName", "register+missingEmail"]);
  });

  it("have one, named for the operation, without named examples", async () => {
    const { tests } = await plan({ input: fixture("regression-v1") });

    expect(tests).toEqual([
      {
        operationId: "getTodo",
        name: "Fetch a todo",
        suiteName: "Regression V1 Fixture",
        source: "#/paths/~1todos~1{id}/get",
        method: "GET",
        endpoint: "/todos/1",
        phase: "main",
        tags: ["openapi"],
        dependsOn: [],
        validation: "example",
      },
    ]);
  });

  it("say why an operation cannot be tested", async () => {
    const { tests } = await plan({ input: fixture("edge-cases") });
    const skipped = tests.flatMap(({ operationId, skipReason }) => (skipReason ? [[operationId, skipReason]] : []));

    expect(Object.fromEntries(skipped)).toEqual({
      pingMultiOpServer: "the operation has several servers: choose one with test.openapiServer",
      unsupportedStyleParam: "unsupported parameter serialization for query parameter 'tags'",
      unsupportedBodyMedia: "request bodies of type application/xml are not supported",
      forcedStatusMismatch: "x-spectest.status 404 has no matching response",
      noUsableStatus: "no usable response status",
      unknownGenerator: "x-spectest.generate is not a known field with a valid value",
    });
  });

  it("take the path prefix of the chosen server", async () => {
    const endpoint = async (openapiServer?: string | number) =>
      (await plan({ input: fixture("edge-cases"), openapiServer })).of("pingMultiServer");

    expect((await endpoint()).endpoint).toBe("/ping");
    expect((await endpoint(0)).endpoint).toBe("/v1/ping");
    expect((await endpoint("/v2")).endpoint).toBe("/v2/ping");
    expect((await endpoint("/v9")).skipReason).toBe("the document has no server '/v9'");
  });

  it("fill in only what the document gives, unless asked to make it up", async () => {
    const paths = {
      "/pets/{id}": {
        get: {
          operationId: "getPet",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer", minimum: 5 } }],
          responses: ok,
        },
      },
    };

    const plain = await plan({ document: document(paths) });
    expect(plain.of("getPet").skipReason).toBe("no example for required path parameter 'id'");
    const synthesized = await plan({ document: document(paths), synthesizeExamples: true });
    expect(synthesized.of("getPet").endpoint).toBe("/pets/5");
  });

  it("cover QUERY, additional methods and whole query strings", async () => {
    const parameters = [
      {
        name: "q",
        in: "querystring",
        content: { "application/x-www-form-urlencoded": { example: { a: 1, b: "x y" } } },
      },
    ];
    const { tests } = await plan({
      document: {
        ...document({
          "/search": {
            query: { operationId: "search", parameters, responses: ok },
            additionalOperations: { PURGE: { operationId: "purge", responses: ok } },
          },
        }),
        openapi: "3.2.0",
      },
    });

    expect(tests.map(({ method, endpoint }) => `${method} ${endpoint}`)).toEqual([
      "QUERY /search?a=1&b=x+y",
      "PURGE /search",
    ]);
  });

  it("leave out internal, deprecated and excluded operations", async () => {
    const paths = {
      "/a": { get: { operationId: "a", responses: ok } },
      "/b": { get: { operationId: "b", "x-internal": true, responses: ok } },
      "/c": { get: { operationId: "c", deprecated: true, responses: ok } },
      "/d": { get: { operationId: "d", tags: ["admin"], responses: ok } },
    };
    const options = { includeInternal: false, includeDeprecated: false, excludeTags: ["admin"] };

    expect((await plan({ document: document(paths), ...options })).ids).toEqual(["a"]);
  });

  it("refuse a document that is not OpenAPI 3", async () => {
    await expect(planTests({ document: { swagger: "2.0" } })).rejects.toThrow("not an OpenAPI 3.0, 3.1 or 3.2");
  });

  it("keep a recursive schema, and skip a reference that leads nowhere", async () => {
    const response = (ref: string) => ({
      "200": {
        description: "OK",
        content: { "application/json": { schema: { $ref: `#/components/schemas/${ref}` } } },
      },
    });
    const { tests } = await plan({
      document: document(
        {
          "/tree": { get: { operationId: "tree", responses: response("Node") } },
          "/loop": { get: { operationId: "loop", responses: response("Loop") } },
          "/gone": { get: { operationId: "gone", responses: response("Gone") } },
        },
        {
          components: {
            schemas: {
              Node: { type: "object", properties: { child: { $ref: "#/components/schemas/Node" } } },
              Loop: { $ref: "#/components/schemas/Loop" },
            },
          },
        },
      ),
    });

    expect(tests.map(({ operationId, skipReason }) => [operationId, skipReason])).toEqual([
      ["tree", undefined],
      ["loop", "circular ref '#/components/schemas/Loop'"],
      ["gone", "unresolved ref '#/components/schemas/Gone'"],
    ]);
  });

  it("warn when x-validations rules would go unchecked", async () => {
    const schema = { type: "object", "x-validations": [{ rule: "self.id > 0", message: "positive" }] };
    const paths = {
      "/a": {
        get: {
          operationId: "a",
          responses: { "200": { description: "OK", content: { "application/json": { schema } } } },
        },
      },
    };

    const { diagnostics } = await plan({ document: document(paths) });
    expect(diagnostics.map(({ code, path }) => [code, path])).toEqual([
      ["testing.uncheckedRules", "#/paths/~1a/get/responses/200"],
    ]);
  });
});

describe("negative cases", () => {
  const input = fixture("negative-testing");
  const enabled = { enabled: true };
  const isNegative = (id: string) => id.includes("+__negative-");

  it("are only made when asked for", async () => {
    expect((await plan({ input })).ids.filter(isNegative)).toEqual([]);
  });

  it("break one constraint of the body or the query at a time", async () => {
    const { ids } = await plan({ input, negativeTests: enabled });

    expect(ids.filter((id) => id.startsWith("createAccount+__")).map((id) => id.replace(/.*__negative-/, ""))).toEqual([
      "email-required",
      "email-min-length",
      "email-max-length",
      "email-pattern",
      "email-type",
      "age-required",
      "age-minimum",
      "age-maximum",
      "age-type",
      "role-enum",
      "role-type",
      "additional-properties",
      "referralcode-min-length",
      "referralcode-max-length",
    ]);
  });

  it("are not made for links, opted-out operations or real side effects", async () => {
    const { ids } = await plan({ input, negativeTests: enabled });
    const operations = new Set(ids.filter(isNegative).map((id) => id.split("+")[0]));

    expect([...operations]).toEqual(["createAccount", "createGizmoSingularExample"]);
  });

  it("stop at the cap", async () => {
    const { ids } = await plan({ input, negativeTests: { enabled: true, maxCasesPerOperation: 2 } });

    expect(ids.filter((id) => id.startsWith("createAccount+__"))).toHaveLength(2);
  });
});

describe("auth cases", () => {
  const securitySchemes = {
    token: { type: "http", scheme: "bearer" },
    login: { type: "http", scheme: "basic" },
    key: { type: "apiKey", in: "query", name: "api_key" },
    cert: { type: "mutualTLS" },
  };
  const credentials = () => ({ headers: { authorization: "Bearer good" } });

  async function authCases(operation: Record<string, unknown>, options: RunOptions = {}) {
    const get = { operationId: "a", responses: ok, ...operation };
    const { negativeTests, ...rest } = options;
    const { ids } = await plan({
      document: document({ "/a": { get } }, { components: { securitySchemes } }),
      auth: { token: credentials, login: credentials, key: credentials },
      negativeTests: { enabled: true, ...negativeTests },
      ...rest,
    });
    return ids.filter((id) => id.includes("__negative-auth-")).map((id) => id.replace(/.*__negative-auth-/, ""));
  }

  it("send no credentials, and invalid ones for each alternative", async () => {
    const security = [{ token: ["read"] }, { token: ["admin"] }, { login: [], key: [] }];
    expect(await authCases({ security })).toEqual(["missing", "invalid-token", "invalid-login-key"]);
  });

  it("do not need valid credentials", async () => {
    expect(await authCases({ security: [{ token: [] }] }, { auth: {} })).toEqual(["missing", "invalid-token"]);
  });

  it("are not made where anyone is let in, nor where they are turned off", async () => {
    const security = [{ token: [] }];
    expect(await authCases({})).toEqual([]);
    expect(await authCases({ security: [{ token: [] }, {}] })).toEqual([]);
    expect(await authCases({ security, "x-spectest": { security: "none" } })).toEqual([]);
    expect(await authCases({ security, "x-spectest": { negative: { enabled: false } } })).toEqual([]);
    expect(await authCases({ security, tags: ["real-backend"] })).toEqual([]);
    expect(await authCases({ security }, { negativeTests: { auth: false } })).toEqual([]);
    expect(await authCases({ security }, { negativeTests: { enabled: false } })).toEqual([]);
  });

  it("leave out made-up credentials for a scheme that has none, unless a hook gives them", async () => {
    const security = [{ cert: [] }];
    expect(await authCases({ security }, { auth: {} })).toEqual(["missing"]);
    const auth = { cert: { valid: credentials, invalid: credentials } };
    expect(await authCases({ security }, { auth })).toEqual(["missing", "invalid-cert"]);
  });

  it("lack a scope when a hook has such credentials, and no alternative accepts them", async () => {
    const auth = { token: { valid: credentials, insufficientScope: credentials } };
    const scoped = async (security: unknown[]) =>
      (await authCases({ security }, { auth })).filter((id) => id.startsWith("scope"));
    expect(await scoped([{ token: ["read"] }, { token: ["admin"] }])).toEqual(["scope-token"]);
    expect(await scoped([{ token: [] }])).toEqual([]);
    expect(await scoped([{ token: ["read"] }, { token: [] }])).toEqual([]);
    expect(await scoped([{ token: ["read"], key: [] }])).toEqual([]);
  });

  it("never stand in for the documented response to invalid input", async () => {
    const parameters = [{ name: "q", in: "query", schema: { type: "integer" }, example: 1 }];
    const responses = { ...ok, "401": { description: "" }, "422": { description: "" } };
    const { tests } = await runTests({
      document: document(
        { "/a": { get: { operationId: "a", parameters, responses, security: [{ token: [] }] } } },
        { components: { securitySchemes } },
      ),
      auth: { token: credentials },
      negativeTests: { enabled: true },
      fetch: (request) => {
        const isKnown = request.headers.get("authorization") === "Bearer good";
        const isValid = request.url.endsWith("q=1");
        return new Response(null, { status: isKnown ? (isValid ? 200 : 422) : 401 });
      },
    }).then(({ results }) => ({ tests: results.map(({ operationId, status }) => [operationId, status]) }));
    expect(tests).toEqual([
      ["a", "passed"],
      ["a+__negative-auth-missing", "passed"],
      ["a+__negative-auth-invalid-token", "passed"],
      ["a+__negative-q-type", "passed"],
    ]);
  });
});

describe("dependencies", () => {
  const input = fixture("links");

  it("come from links, and bring a selected case's prerequisites", async () => {
    const { tests } = await plan({ input, operationIds: ["getOrder"] });

    expect(tests.map(({ operationId, dependsOn, requiredBy }) => [operationId, dependsOn, requiredBy])).toEqual([
      ["createOrder", [], "getOrder"],
      ["getOrder", ["createOrder"], undefined],
    ]);
  });

  it("never bring an excluded operation back", async () => {
    const source = {
      post: {
        operationId: "create",
        "x-internal": true,
        responses: {
          "201": {
            description: "Created",
            links: { get: { operationId: "get", parameters: { id: "$response.body#/id" } } },
          },
        },
      },
    };
    const parameters = [{ name: "id", in: "path", required: true, schema: { type: "string" } }];
    const paths = { "/a": source, "/a/{id}": { get: { operationId: "get", parameters, responses: ok } } };

    const { tests } = await plan({ document: document(paths), includeInternal: false });
    expect(tests.map(({ operationId, skipReason }) => [operationId, skipReason])).toEqual([
      ["get", "no example for required path parameter 'id'"],
    ]);
  });

  it("of a suite may name a generated case, or the operation it is the only case of", async () => {
    const tests: TestCase[] = [{ name: "after", endpoint: "/x", dependsOn: ["createAccount"] }];
    const { of } = await plan({ input: fixture("negative-testing"), suites: [{ tests }] });

    expect(of("after").dependsOn).toEqual(["createAccount+success"]);
  });

  it("are rejected with the whole chain when they form a cycle", async () => {
    const tests = [
      { name: "a", endpoint: "/", dependsOn: ["b"] },
      { name: "b", endpoint: "/", dependsOn: ["c"] },
      { name: "c", endpoint: "/", dependsOn: ["b"] },
    ];

    await expect(planTests({ suites: [{ tests }] })).rejects.toThrow("depend on each other: b → c → b");
  });

  it("are rejected on a later phase", async () => {
    const suites = [
      { tests: [], setup: [{ name: "a", endpoint: "/", dependsOn: ["b"] }], teardown: [{ name: "b", endpoint: "/" }] },
    ];

    await expect(planTests({ suites })).rejects.toThrow('"a" (setup) depends on "b"');
  });
});

describe("selection", () => {
  const tests: TestCase[] = [
    ...setup([{ name: "prepare", endpoint: "/prepare" }]),
    { name: "Log in", endpoint: "/login", tags: "auth" },
    { name: "Log out", endpoint: "/logout", tags: ["auth", "slow"], dependsOn: ["Log in"] },
    { name: "Fail", endpoint: "/fail", response: { status: 404 } },
  ];
  const ids = async (options: RunOptions) => (await plan({ suites: [{ tests }], ...options })).ids;

  it("keeps matching cases, those they depend on, and the setup of their suite", async () => {
    expect(await ids({})).toEqual(["prepare", "Log in", "Log out", "Fail"]);
    expect(await ids({ tags: ["SLOW"] })).toEqual(["prepare", "Log in", "Log out"]);
    expect(await ids({ filter: "^log i" })).toEqual(["prepare", "Log in"]);
    expect(await ids({ happy: true })).toEqual(["prepare", "Log in", "Log out"]);
    expect(await ids({ suites: [{ tests: [...tests.slice(0, 3), ...focus(tests.slice(3))] }] })).toEqual([
      "prepare",
      "Fail",
    ]);
  });

  it("of an operation includes only the suite cases that call it", async () => {
    const suites = [
      {
        tests: [
          { name: "reads one", endpoint: "/orders/7?full=1" },
          { name: "elsewhere", endpoint: "/health" },
        ],
      },
    ];
    const { ids: selected } = await plan({ input: fixture("links"), suites, operationIds: ["getOrder"] });

    expect(selected).toEqual(["reads one", "createOrder", "getOrder"]);
  });

  it("reads the suites of a folder when told where they are", async () => {
    const directory = await mkdtemp(join(tmpdir(), "sdksmith-suites-"));
    onTestFinished(() => rm(directory, { recursive: true, force: true }));
    await writeFile(join(directory, "a.spectest.yaml"), "- { name: from yaml, endpoint: / }");
    await writeFile(
      join(directory, "b.spectest.mjs"),
      'export default { name: "B", setup: [{ name: "first", endpoint: "/" }], tests: [{ name: "second", endpoint: "/" }] };',
    );

    expect((await plan({ testDir: directory })).ids).toEqual(["first", "from yaml", "second"]);
    await writeFile(join(directory, "c.spectest.json"), "{}");
    await expect(plan({ testDir: directory })).rejects.toThrow("must export a list of test cases");
  });

  it("leaves the cases it is given unchanged", async () => {
    const before = JSON.stringify(tests);
    delay(tests, 5);
    await ids({ tags: ["slow"] });

    expect(JSON.stringify(tests)).toBe(before);
  });
});

describe("invalid input", () => {
  it("is refused before anything runs", async () => {
    const suites = [{ tests: [{ name: "a", endpoint: "/" }] }];
    const fetch = () => new Response();
    const invalid: [RunOptions, string][] = [
      [{ suites }, "set baseUrl, or pass fetch"],
      [{ suites, baseUrl: "localhost:3000" }, "options.baseUrl must be an http(s) URL"],
      [{ suites, fetch, timeout: -1 }, "options.timeout must be a positive number"],
      [{ suites, fetch, filter: "(" }, "options.filter must be a regular expression"],
      [{ suites, fetch, recording: "record" }, "a server that sdksmith starts"],
      [{ suites, fetch, recordingRedact: { values: ["abc"] } }, "at least 4 characters"],
      [
        { suites, fetch, negativeTests: { max: 1 } as object },
        "options.negativeTests has options sdksmith does not know: max",
      ],
      [{ suites, fetch, input: "a", document: {} }, "either input or document"],
      [{ suites: [{ tests: [{ name: "a" } as TestCase] }], fetch }, "needs a name and an endpoint"],
      [
        {
          suites: [
            { tests: [{ name: "a", operationId: "x", endpoint: "/" }] },
            { tests: [{ name: "b", operationId: "x", endpoint: "/" }] },
          ],
          fetch,
        },
        'Two cases have the operationId "x"',
      ],
    ];

    for (const [options, message] of invalid) {
      await expect(runTests(options)).rejects.toThrow(message);
    }
  });
});
