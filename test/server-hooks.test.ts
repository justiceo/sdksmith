import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { convertOpenApiToZod } from "../src/index.js";

// What an application needs from the hooks to give every response one error shape and one log line: the request's
// context wherever an error is produced, a place to answer between matching and authentication, and the body's bytes.

interface ServerResult {
  status: number;
  headers: Record<string, string>;
  body: unknown;
}
interface HookContext {
  app?: { requestId: string };
  operation?: { operationId: string };
  path: string;
  bodyBytes?: Uint8Array;
  rawBody?: string;
}
interface Module {
  createServer(options?: Record<string, unknown>): {
    fetch(request: Request, bindings?: unknown): Promise<Response>;
    handle(request: unknown, bindings?: unknown): Promise<ServerResult>;
    inject(name: string, overrides?: Record<string, unknown>): Promise<ServerResult>;
  };
  serverExamples: Record<string, unknown>;
}

const document = {
  openapi: "3.1.0",
  info: { title: "Hooks", version: "1.0.0" },
  paths: {
    "/notes/{noteId}": {
      get: {
        operationId: "notesGet",
        security: [{ token: [] }],
        parameters: [{ name: "noteId", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          "200": {
            description: "OK",
            content: {
              "application/json": {
                schema: { type: "object", required: ["id"], properties: { id: { type: "string" } } },
              },
            },
          },
        },
      },
    },
    "/inbound": {
      post: {
        operationId: "inboundReceive",
        requestBody: { required: true, content: { "message/rfc822": { schema: { type: "string" } } } },
        responses: { "204": { description: "OK" } },
      },
    },
  },
  components: { securitySchemes: { token: { type: "http", scheme: "bearer" } } },
};

const generatedDir = join(process.cwd(), `.generated-hooks-${process.pid}`);
const mediaTypes = ["application/json", "message/rfc822"];
let mod: Module;
let lean: Module;

async function generate(name: string, options: Record<string, unknown>): Promise<Module> {
  const result = convertOpenApiToZod(document, {
    outputMode: "singleFile",
    includeServer: true,
    mediaTypes,
    ...options,
  });
  const file = join(generatedDir, `${name}.mts`);
  await writeFile(file, result.outputs[0].contents, "utf8");
  return (await import(pathToFileURL(file).href)) as Module;
}

beforeAll(async () => {
  await mkdir(generatedDir, { recursive: true });
  mod = await generate("hooks", {});
  lean = await generate("lean", { includeServerExamples: false });
});

afterAll(async () => {
  await rm(generatedDir, { recursive: true, force: true });
});

class Refused extends Error {}

function server(overrides: Record<string, unknown> = {}) {
  let requests = 0;
  return mod.createServer({
    context: () => ({ requestId: `req_${++requests}` }),
    security: {
      token: ({ credential }: { credential?: string }) => {
        if (credential === "throws") {
          throw new Refused("verifier refused");
        }
        return credential ? { verdict: "accept", principal: credential, scopes: [] } : { verdict: "skip" };
      },
    },
    handlers: {
      notesGet: ({ noteId }: { noteId: string }) => {
        if (noteId === "boom") {
          throw new Refused("handler refused");
        }
        return { id: noteId };
      },
      inboundReceive: () => undefined,
    },
    formatError: (error: { code: string; status: number }, context: HookContext) => ({
      code: error.code,
      requestId: context.app?.requestId,
      operationId: context.operation?.operationId,
    }),
    onError: (error: unknown, context: HookContext) =>
      error instanceof Refused
        ? {
            status: 422,
            headers: {},
            body: {
              message: error.message,
              requestId: context.app?.requestId,
              operationId: context.operation?.operationId,
            },
          }
        : undefined,
    ...overrides,
  });
}

function get(target: ReturnType<typeof server>, path: string, token?: string): Promise<ServerResult> {
  return target.handle(
    new Request(`http://api.test${path}`, { headers: token ? { authorization: `Bearer ${token}` } : {} }),
  );
}

describe("server hooks see the request they answer", () => {
  it("gives formatError the context, with and without a matched operation", async () => {
    const target = server();
    expect((await get(target, "/nowhere")).body).toEqual({ code: "notFound", requestId: "req_1" });
    expect((await get(target, "/notes/n1")).body).toEqual({
      code: "unauthorized",
      requestId: "req_2",
      operationId: "notesGet",
    });
  });

  it("gives onError the context for a handler's error", async () => {
    const result = await get(server(), "/notes/boom", "t");
    expect(result).toMatchObject({
      status: 422,
      body: { message: "handler refused", requestId: "req_1", operationId: "notesGet" },
    });
  });

  it("sends a verifier's and a hook's errors to onError too", async () => {
    expect(await get(server(), "/notes/n1", "throws")).toMatchObject({
      status: 422,
      body: { message: "verifier refused", requestId: "req_1", operationId: "notesGet" },
    });

    const beforeMatch = server({
      onRequest: () => {
        throw new Refused("closed");
      },
    });
    const result = await get(beforeMatch, "/notes/n1", "t");
    expect(result).toMatchObject({ status: 422, body: { message: "closed", requestId: "req_1" } });
    expect((result.body as { operationId?: string }).operationId).toBeUndefined();
  });

  it("answers the generic 500 when the context factory throws, with no app in the context", async () => {
    const seen: HookContext[] = [];
    const target = server({
      context: () => {
        throw new Error("no database");
      },
      onError: (_error: unknown, context: HookContext) => {
        seen.push(context);
        return undefined;
      },
    });
    expect(await get(target, "/notes/n1", "t")).toMatchObject({ status: 500, body: { code: "internal" } });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.app).toBeUndefined();
  });

  it("answers the generic 500 when onError itself throws", async () => {
    const target = server({
      onError: () => {
        throw new Error("logger down");
      },
    });
    expect(await get(target, "/notes/boom", "t")).toMatchObject({
      status: 500,
      body: { code: "internal", operationId: "notesGet" },
    });
  });

  it("runs onMatch after matching and before authentication", async () => {
    const target = server({
      onMatch: ({ operation }: { operation: { operationId: string } }) =>
        operation.operationId === "notesGet" ? { status: 404, headers: {}, body: { code: "switched_off" } } : undefined,
    });
    // No credential: without onMatch this is a 401.
    expect(await get(target, "/notes/n1")).toMatchObject({ status: 404, body: { code: "switched_off" } });
    expect((await get(target, "/nowhere")).status).toBe(404);
  });

  it("keeps the body's bytes beside its text", async () => {
    const bytes = new Uint8Array([0x46, 0x72, 0x6f, 0x6d, 0x3a, 0x20, 0xff, 0xfe, 0x0d, 0x0a]);
    let seen: HookContext | undefined;
    const target = server({
      handlers: {
        notesGet: () => ({ id: "n" }),
        inboundReceive: (_input: unknown, ctx: HookContext) => {
          seen = ctx;
        },
      },
    });
    const result = await target.handle(
      new Request("http://api.test/inbound", {
        method: "POST",
        headers: { "content-type": "message/rfc822" },
        body: bytes,
      }),
    );
    expect(result.status).toBe(204);
    expect(Array.from(seen?.bodyBytes ?? [])).toEqual(Array.from(bytes));
    // The text reading replaced the two bytes that are not UTF-8, which is why the bytes are kept.
    expect(seen?.rawBody).toContain("\ufffd");
  });
});

describe("host bindings", () => {
  it("hands what the host passed beside the request to the context factory", async () => {
    const target = server({
      context: (_request: unknown, bindings: { region: string }) => ({ requestId: `req_${bindings.region}` }),
    });
    const response = await target.fetch(new Request("http://api.test/nowhere"), { region: "lhr" });
    expect(await response.json()).toEqual({ code: "notFound", requestId: "req_lhr" });
  });
});

describe("includeServerExamples: false", () => {
  it("leaves the examples out, and inject() sends what it is given", async () => {
    expect(Object.keys(mod.serverExamples)).toEqual(["inboundReceive", "notesGet"]);
    expect(lean.serverExamples).toEqual({});

    const target = lean.createServer({
      security: { token: () => ({ verdict: "accept", principal: "t", scopes: [] }) },
      handlers: { notesGet: ({ noteId }: { noteId: string }) => ({ id: noteId }), inboundReceive: () => undefined },
    });
    expect(await target.inject("notesGet", { params: { noteId: "n7" } })).toMatchObject({
      status: 200,
      body: { id: "n7" },
    });
  });
});
