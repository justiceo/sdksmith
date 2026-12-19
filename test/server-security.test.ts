import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { execFile } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { convertOpenApiToZod } from "../src/index.js";
import { loadOpenApiDocument } from "../src/loader.js";

const execFileAsync = promisify(execFile);
const generatedDir = join(process.cwd(), `.generated-security-${process.pid}`);
const mediaTypes = ["application/json", "application/x-www-form-urlencoded"];

interface Result {
  status: number;
  headers: Record<string, string>;
  body: unknown;
}
interface VerifierArgs {
  credential?: string;
  app: { tenant: string };
  request: { rawBody?: string };
}
type Input = Record<string, unknown>;
interface HandlerContext {
  auth: Record<string, { provider?: string } | undefined>;
  operation?: { operationId: string };
  reply(status: number, body?: unknown, headers?: Record<string, string>): unknown;
}
interface BodySchema {
  refine(check: (body: { name?: string }) => boolean, options: { message: string }): unknown;
}
interface Module {
  createServer(options?: Record<string, unknown>): {
    fetch(request: Request): Promise<Response>;
    handle(request: unknown): Promise<Result>;
  };
  accept(principal: unknown, scopes?: string[]): unknown;
  reject(status?: number, body?: unknown): unknown;
  skip(): unknown;
}

let mod: Module;

beforeAll(async () => {
  await mkdir(generatedDir, { recursive: true });
  const document = await loadOpenApiDocument(join("test", "fixtures", "secured", "openapi.yaml"));
  const result = convertOpenApiToZod(document, { outputMode: "singleFile", includeServer: true, mediaTypes });
  const file = join(generatedDir, "secured.mts");
  await writeFile(file, result.outputs[0].contents, "utf8");
  mod = (await import(pathToFileURL(file).href)) as Module;
});

afterAll(async () => {
  await rm(generatedDir, { recursive: true, force: true });
});

const tokens: Record<string, string[]> = { reader: ["items.read"], writer: ["items.write"], admin: ["items.admin"] };

function security(calls: string[] = []) {
  return {
    bearer: ({ credential }: VerifierArgs) => {
      calls.push(`bearer:${credential ?? "-"}`);
      if (!credential) {
        return mod.skip();
      }
      const scopes = tokens[credential];
      return scopes ? mod.accept({ token: credential }, scopes) : mod.reject(401);
    },
    session: ({ credential, app }: VerifierArgs) => {
      calls.push(`session:${credential ?? "-"}`);
      if (!credential) {
        return mod.skip();
      }
      return credential === "good" ? mod.accept({ userId: `u-${app.tenant}` }) : mod.reject(401);
    },
    signature: ({ credential, request }: VerifierArgs) =>
      credential === `sig:${request.rawBody}` ? mod.accept({ provider: "pay" }) : mod.reject(401),
  };
}

function handlers(overrides: Record<string, unknown> = {}) {
  return {
    health: () => ({ ok: true }),
    itemGet: (input: Input, ctx: HandlerContext) => ({ id: input.itemId, name: JSON.stringify(ctx.auth) }),
    itemCreate: (input: Input, ctx: HandlerContext) => ctx.reply(201, { id: "it_new", name: input.name }),
    feedGet: (_input: Input, ctx: HandlerContext) => ({ personal: ctx.auth.session !== undefined }),
    thingGet: (input: Input, ctx: HandlerContext) =>
      ctx.reply(204, undefined, { "x-ids": `${input.path_id},${input.query_id}` }),
    paymentHook: (input: Input, ctx: HandlerContext) =>
      ctx.reply(204, undefined, { "x-event": `${input.event}:${ctx.auth.signature?.provider}` }),
    oauthToken: (input: Input) => ({ access_token: `${input.grant_type}:${input.code}` }),
    ...overrides,
  };
}

function server(options: Record<string, unknown> = {}) {
  return mod.createServer({
    context: () => ({ tenant: "t1" }),
    security: security(),
    handlers: handlers(),
    ...options,
  });
}

async function call(target: { fetch(request: Request): Promise<Response> }, path: string, init: RequestInit = {}) {
  const response = await target.fetch(new Request(`http://api.test${path}`, init));
  const text = await response.text();
  return { status: response.status, headers: response.headers, body: text ? JSON.parse(text) : undefined };
}

describe("generated server security", () => {
  it("refuses to start without a handler for every operation", () => {
    expect(() => mod.createServer({ security: security(), handlers: { health: () => ({ ok: true }) } })).toThrow(
      /no handler for operation feedGet/,
    );
  });

  it("refuses to start without a verifier for every scheme in use", () => {
    const { signature: _, ...partial } = security();
    expect(() => mod.createServer({ security: partial, handlers: handlers() })).toThrow(
      /no security verifier for signature/,
    );
    expect(() => mod.createServer({ handlers: handlers() })).toThrow(/no security verifier/);
  });

  it("serves public operations without credentials", async () => {
    expect(await call(server(), "/health")).toMatchObject({ status: 200, body: { ok: true } });
  });

  it("answers 401 with a challenge when every alternative skips", async () => {
    const result = await call(server(), "/items/it_1");
    expect(result.status).toBe(401);
    expect(result.headers.get("www-authenticate")).toBe("Bearer");
    expect(result.body).toMatchObject({ code: "unauthorized" });
  });

  it("authenticates before validating, so an anonymous caller learns nothing about the input", async () => {
    expect((await call(server(), "/items/NOT-VALID")).status).toBe(401);
    expect((await call(server(), "/items/NOT-VALID", { headers: { authorization: "Bearer reader" } })).status).toBe(
      400,
    );
  });

  it("never falls back to another scheme after a reject", async () => {
    const calls: string[] = [];
    const target = server({ security: security(calls) });
    const result = await call(target, "/items/it_1", {
      headers: { authorization: "Bearer stolen", cookie: "sid=good" },
    });
    expect(result.status).toBe(401);
    expect(calls).toEqual(["bearer:stolen"]);
  });

  it("answers 403 when an accepted credential lacks a required scope", async () => {
    const result = await call(server(), "/items", {
      method: "POST",
      headers: { authorization: "Bearer reader", "content-type": "application/json" },
      body: JSON.stringify({ name: "x" }),
    });
    expect(result.status).toBe(403);
    expect(result.body).toMatchObject({ code: "forbidden", message: "Missing scope items.write." });
  });

  it("tries the next alternative when an accepted credential lacks the first one's scopes", async () => {
    const result = await call(server(), "/items", {
      method: "POST",
      headers: { authorization: "Bearer admin", "content-type": "application/json" },
      body: JSON.stringify({ name: "x" }),
    });
    expect(result.status).toBe(201);
  });

  it("tries the next alternative after a skip and gives the handler its principal", async () => {
    const result = await call(server(), "/items/it_1", { headers: { cookie: "sid=good" } });
    expect(result).toMatchObject({
      status: 200,
      body: { id: "it_1", name: JSON.stringify({ session: { userId: "u-t1" } }) },
    });
  });

  it("makes auth optional with an empty alternative, even one listed first", async () => {
    expect((await call(server(), "/feed")).body).toEqual({ personal: false });
    expect((await call(server(), "/feed", { headers: { cookie: "sid=good" } })).body).toEqual({ personal: true });
    expect((await call(server(), "/feed", { headers: { cookie: "sid=bad" } })).status).toBe(401);
  });

  it("gives verifiers the raw body, for signatures", async () => {
    const body = JSON.stringify({ event: "paid", extra: 1 });
    const signed = await call(server(), "/hooks/payments", {
      method: "POST",
      headers: { "content-type": "application/json", "x-signature": `sig:${body}` },
      body,
    });
    expect(signed.status).toBe(204);
    expect(signed.headers.get("x-event")).toBe("paid:pay");
    const forged = await call(server(), "/hooks/payments", {
      method: "POST",
      headers: { "content-type": "application/json", "x-signature": "sig:{}" },
      body,
    });
    expect(forged.status).toBe(401);
  });

  it("parses form bodies", async () => {
    const result = await call(server(), "/oauth/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "grant_type=authorization_code&code=abc",
    });
    expect(result).toMatchObject({ status: 200, body: { access_token: "authorization_code:abc" } });
  });

  it("prefixes parameters whose names collide in the flat input", async () => {
    const result = await call(server(), "/things/p1?id=q1");
    expect(result.headers.get("x-ids")).toBe("p1,q1");
  });

  it("applies refine to the body schema", async () => {
    const target = server({
      refine: {
        itemCreate: (schema: BodySchema) =>
          schema.refine((body) => body.name !== "forbidden", { message: "Name not allowed." }),
      },
    });
    const send = (name: string) =>
      call(target, "/items", {
        method: "POST",
        headers: { authorization: "Bearer writer", "content-type": "application/json" },
        body: JSON.stringify({ name }),
      });
    expect((await send("ok")).status).toBe(201);
    const refused = await send("forbidden");
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.body)).toContain("Name not allowed.");
  });

  it("formats the server's own errors with formatError", async () => {
    const target = server({
      formatError: (error: { code: string; status: number }) => ({ error: error.code, status: error.status }),
    });
    expect((await call(target, "/nowhere")).body).toEqual({ error: "notFound", status: 404 });
    expect((await call(target, "/items/it_1")).body).toEqual({ error: "unauthorized", status: 401 });
  });

  it("runs onRequest, beforeHandler and onResponse", async () => {
    const seen: string[] = [];
    const target = server({
      onRequest: ({ method }: { method: string }) =>
        method === "OPTIONS" ? { status: 204, headers: { allow: "GET" }, body: undefined } : undefined,
      beforeHandler: (input: Input) =>
        input.itemId === "it_limit" ? { status: 429, headers: {}, body: { message: "slow down" } } : undefined,
      onResponse: (result: Result, ctx: HandlerContext) => {
        seen.push(`${ctx.operation?.operationId ?? "-"}:${result.status}`);
        return { ...result, headers: { ...result.headers, "x-seen": "1" } };
      },
    });
    const preflight = await call(target, "/items/it_1", { method: "OPTIONS" });
    expect(preflight.status).toBe(204);
    const limited = await call(target, "/items/it_limit", { headers: { cookie: "sid=good" } });
    expect(limited.status).toBe(429);
    expect(limited.headers.get("x-seen")).toBe("1");
    expect(seen).toEqual(["-:204", "itemGet:429"]);
  });

  it("reports or rejects replies that break their schema, and strips undeclared fields", async () => {
    const reported: unknown[] = [];
    const broken = { itemGet: () => ({ id: 1 }), health: () => ({ ok: true, secret: "s" }) };
    const report = server({
      handlers: handlers(broken),
      validateResponses: "report",
      onResponseIssues: (issues: unknown[]) => reported.push(...issues),
    });
    expect((await call(report, "/items/it_1", { headers: { cookie: "sid=good" } })).status).toBe(200);
    expect(reported.length).toBeGreaterThan(0);
    expect((await call(report, "/health")).body).toEqual({ ok: true });
    const strict = server({ handlers: handlers(broken), validateResponses: "error" });
    expect((await call(strict, "/items/it_1", { headers: { cookie: "sid=good" } })).status).toBe(500);
  });

  it("answers a throwing context factory with a 500 that onResponse still sees", async () => {
    const seen: number[] = [];
    const target = server({
      context: () => {
        throw new Error("database down");
      },
      onResponse: (result: Result) => {
        seen.push(result.status);
        return undefined;
      },
    });
    const result = await call(target, "/health");
    expect(result.status).toBe(500);
    expect(result.body).toMatchObject({ code: "internal" });
    expect(seen).toEqual([500]);
  });

  it("refuses form and text bodies an operation doesn't declare", async () => {
    for (const [contentType, body] of [
      ["application/x-www-form-urlencoded", "name=x"],
      ["text/plain", JSON.stringify({ name: "x" })],
    ]) {
      const result = await call(server(), "/items", {
        method: "POST",
        headers: { authorization: "Bearer writer", "content-type": contentType! },
        body,
      });
      expect(result.status).toBe(415);
    }
  });

  it("takes rawBody alongside a pre-parsed body in handle()", async () => {
    const body = JSON.stringify({ event: "paid" });
    const result = await server().handle({
      method: "POST",
      url: "/hooks/payments",
      headers: { "content-type": "application/json", "x-signature": `sig:${body}` },
      body: JSON.parse(body),
      rawBody: body,
    });
    expect(result.status).toBe(204);
  });

  it("picks the body schema by content type when an operation accepts several", async () => {
    const doc = {
      openapi: "3.1.0",
      info: { title: "Media", version: "1" },
      paths: {
        "/notes": {
          post: {
            operationId: "noteCreate",
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: { type: "object", required: ["text"], properties: { text: { type: "string" } } },
                },
                "application/x-www-form-urlencoded": {
                  schema: { type: "object", required: ["body"], properties: { body: { type: "string" } } },
                },
              },
            },
            responses: { "204": { description: "OK" } },
          },
        },
      },
    };
    const file = join(generatedDir, "media.mts");
    await writeFile(
      file,
      convertOpenApiToZod(doc, { outputMode: "singleFile", includeServer: true, mediaTypes }).outputs[0]!.contents,
      "utf8",
    );
    const media = (await import(pathToFileURL(file).href)) as Module;
    const target = media.createServer({
      handlers: {
        noteCreate: (input: Input, ctx: HandlerContext) =>
          ctx.reply(204, undefined, { "x-got": JSON.stringify(input.body) }),
      },
    });
    const json = await call(target, "/notes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "a" }),
    });
    expect(json.headers.get("x-got")).toBe(JSON.stringify({ text: "a" }));
    const form = await call(target, "/notes", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "body=b",
    });
    expect(form.headers.get("x-got")).toBe(JSON.stringify({ body: "b" }));
    expect(() => media.createServer({ refine: { noteCreate: (schema: unknown) => schema } })).toThrow(
      /refine for noteCreate needs a single request body schema/,
    );
    const wrong = await call(target, "/notes", {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: "x",
    });
    expect(wrong.status).toBe(415);
  });

  it("type-checks handlers, inputs and principals", async () => {
    const dir = join(generatedDir, "types");
    const document = await loadOpenApiDocument(join("test", "fixtures", "secured", "openapi.yaml"));
    const result = convertOpenApiToZod(document, { includeServer: true, mediaTypes });
    const files: string[] = [];
    for (const output of result.outputs) {
      const file = join(dir, output.path);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, output.contents, "utf8");
      files.push(file);
    }
    const usage = join(dir, "api", "usage.ts");
    await writeFile(
      usage,
      `import { accept, createServer, reject, skip, type ServerHandlers, type ServerSecurity } from "./server";

type App = { db: { session(id: string): { userId: string } | undefined } };
const security = {
  bearer: ({ credential }) => (credential ? accept({ token: credential }, ["items.read"]) : skip()),
  session: ({ credential, app }) => {
    const session = credential ? app.db.session(credential) : undefined;
    return session ? accept({ userId: session.userId }) : credential ? reject(401) : skip();
  },
  signature: () => accept({ provider: "pay" as const }),
} satisfies ServerSecurity<App>;

const handlers: ServerHandlers<App, typeof security> = {
  health: () => ({ ok: true }),
  itemGet: ({ itemId }, { auth, app }) => {
    void app.db;
    const who: string = "bearer" in auth ? auth.bearer.token : auth.session.userId;
    return { id: itemId, name: who };
  },
  itemCreate: ({ name, quantity }, { reply, auth }) => {
    const token: string = auth.bearer.token;
    const count: number | undefined = quantity;
    void count;
    return reply(201, { id: token, name });
  },
  feedGet: (_input, { auth }) => ({ personal: "session" in auth }),
  thingGet: ({ path_id, query_id }, { reply }) => {
    const ids: [string, string | undefined] = [path_id, query_id];
    void ids;
    return reply(204);
  },
  paymentHook: ({ event }, { auth, reply }) => {
    const provider: "pay" = auth.signature.provider;
    void provider;
    void event;
    return reply(204);
  },
  oauthToken: ({ grant_type }) => ({ access_token: grant_type }),
};

createServer({ context: () => ({ db: { session: () => undefined } }) as App, security, handlers });

// @ts-expect-error every operation needs a handler
const missing: ServerHandlers<App, typeof security> = { health: () => ({ ok: true }) };
void missing;
const wrong: Partial<ServerHandlers<App, typeof security>> = {
  // @ts-expect-error the flat input has no field "nope"
  itemGet: ({ nope }) => ({ id: nope, name: "x" }),
};
void wrong;
// @ts-expect-error every scheme needs a verifier
const partial: ServerSecurity<App> = { bearer: () => skip() };
void partial;
`,
      "utf8",
    );
    files.push(usage);
    await execFileAsync(join(process.cwd(), "node_modules", ".bin", "tsc"), [
      "--noEmit",
      "--strict",
      "--skipLibCheck",
      "--target",
      "ES2022",
      "--module",
      "ESNext",
      "--moduleResolution",
      "bundler",
      ...files,
    ]).catch((error: Error & { stdout?: string }) => {
      throw new Error(error.stdout ?? error.message, { cause: error });
    });
  }, 30000);
});
