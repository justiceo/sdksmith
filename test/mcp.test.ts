import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it, vi } from "bun:test";
import { convertOpenApiToZod } from "../src/index.js";
import { loadOpenApiDocument } from "../src/loader.js";

// Loose view of JSON results; the assertions check the actual shape.
// biome-ignore lint/suspicious/noExplicitAny: test-only accessor for untyped JSON-RPC results
type Json = any;
interface RpcResponse {
  jsonrpc: "2.0";
  id: unknown;
  result?: Json;
  error?: { code: number; message: string };
}
interface McpModule {
  createMcpServer: (config?: Record<string, unknown>) => {
    handle(message: unknown): Promise<RpcResponse | undefined>;
    fetch(request: Request): Promise<Response>;
  };
}
interface WorkerModule {
  default: { fetch(request: Request, env: Record<string, string>): Promise<Response> };
}

const userId = "3fa85f64-5717-4562-b3fc-2c963f66afa6";

// Generated inside the project tree so the bare "zod" import resolves via node_modules.
async function loadGenerated(): Promise<{ mcp: McpModule; worker: WorkerModule }> {
  const document = await loadOpenApiDocument(join("test", "fixtures", "operations", "openapi.yaml"));
  const result = convertOpenApiToZod(document, {
    outputMode: "singleFile",
    outputFileName: "schemas.mts",
    includeMcpWorker: true,
  });
  const dir = await mkdtemp(join(process.cwd(), ".generated-mcp-"));
  try {
    for (const output of result.outputs) {
      // Bun resolves the worker's extensionless "./schemas" import to schemas.mts.
      await writeFile(join(dir, output.path.replace(/\.ts$/, ".mts")), output.contents, "utf8");
    }
    const mcp = (await import(pathToFileURL(join(dir, "schemas.mts")).href)) as McpModule;
    const worker = (await import(pathToFileURL(join(dir, "mcp-worker.mts")).href)) as WorkerModule;
    return { mcp, worker };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const generated = loadGenerated();

const version = "2026-07-28";
const meta = {
  "io.modelcontextprotocol/protocolVersion": version,
  "io.modelcontextprotocol/clientCapabilities": {},
};

// A 2026-07-28 request: every one carries the protocol version and client capabilities in _meta.
function rpc(method: string, params: Record<string, unknown> = {}, id: unknown = 1) {
  return { jsonrpc: "2.0", id, method, params: { ...params, _meta: meta } };
}

// Streamable HTTP POST with the routing headers derived from the message; `headers` overrides them.
function post(body: Json, headers: Record<string, string> = {}): Request {
  const derived: Record<string, string> = { "mcp-protocol-version": version };
  if (typeof body?.method === "string") {
    derived["mcp-method"] = body.method;
  }
  if (typeof body?.params?.name === "string") {
    derived["mcp-name"] = body.params.name;
  }
  return new Request("https://mcp.example.test/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...derived,
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

function upstream(body: unknown, status = 200) {
  return vi.fn(
    async (_url: string, _init: RequestInit) =>
      new Response(body === undefined ? null : JSON.stringify(body), {
        status,
        headers: body === undefined ? {} : { "content-type": "application/json" },
      }),
  );
}

describe("generated MCP server (runtime)", () => {
  it("answers server/discover with the one supported version and the server's identity", async () => {
    const { mcp } = await generated;
    const server = mcp.createMcpServer({ cacheTtlMs: 60_000 });

    const discovered = await server.handle(rpc("server/discover"));
    expect(discovered?.result).toEqual({
      resultType: "complete",
      supportedVersions: ["2026-07-28"],
      capabilities: { tools: {} },
      ttlMs: 60_000,
      cacheScope: "public",
      _meta: { "io.modelcontextprotocol/serverInfo": { name: "Operations", version: "1.0.0" } },
    });
    expect(await server.handle({ jsonrpc: "2.0", method: "notifications/cancelled", params: {} })).toBeUndefined();
  });

  it("accepts protocol 2026-07-28 when _meta names a version", async () => {
    const { mcp } = await generated;
    const server = mcp.createMcpServer();

    const unsupported = await server.handle({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
      params: { _meta: { ...meta, "io.modelcontextprotocol/protocolVersion": "2025-11-25" } },
    });
    expect(unsupported?.error).toEqual({
      code: -32022,
      message:
        "Unsupported protocol version; this server supports 2026-07-28, or the 2025 revisions through initialize",
      data: { supported: ["2026-07-28"], requested: "2025-11-25" },
    });
    const noCapabilities = await server.handle({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/list",
      params: { _meta: { "io.modelcontextprotocol/protocolVersion": version } },
    });
    expect(noCapabilities?.error?.code).toBe(-32602);
    expect((await server.handle(rpc("ping")))?.error?.code).toBe(-32601);
  });

  it("serves clients of the 2025 revisions without sessions", async () => {
    const { mcp } = await generated;
    const server = mcp.createMcpServer({ fetch: upstream({ id: userId, email: "a@example.com" }) });
    const legacy = (method: string, params?: Record<string, unknown>, id = 1) =>
      server.handle({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) });

    expect((await legacy("initialize", { protocolVersion: "2025-06-18", capabilities: {} }))?.result).toEqual({
      protocolVersion: "2025-06-18",
      capabilities: { tools: {} },
      serverInfo: { name: "Operations", version: "1.0.0" },
    });
    // A version the server doesn't know gets the newest earlier one it does.
    expect((await legacy("initialize", { protocolVersion: "2024-11-05" }))?.result.protocolVersion).toBe("2025-11-25");
    expect(await server.handle({ jsonrpc: "2.0", method: "notifications/initialized" })).toBeUndefined();
    expect((await legacy("ping"))?.result).toEqual({});
    const listed = (await legacy("tools/list"))?.result.tools as Json[];
    expect(listed.map((tool) => tool.name)).toEqual(["getUser", "updateUser"]);
    const called = await legacy("tools/call", { name: "getUser", arguments: { userId } });
    expect(called?.result.structuredContent).toEqual({ id: userId, email: "a@example.com" });
    expect((await legacy("server/discover"))?.error?.code).toBe(-32601);

    const http = (headers: Record<string, string>) =>
      server.fetch(
        new Request("https://mcp.example.test/mcp", {
          method: "POST",
          headers: { "content-type": "application/json", ...headers },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
        }),
      );
    expect((await http({})).status).toBe(200);
    expect((await http({ "mcp-protocol-version": "2025-11-25" })).status).toBe(200);
    expect((await http({ "mcp-protocol-version": "2099-01-01" })).status).toBe(400);
    expect((await http({ "mcp-method": "tools/call" })).status).toBe(400);
  });

  it("lists every operation as a tool with a JSON Schema input and hints", async () => {
    const { mcp } = await generated;
    const response = await mcp.createMcpServer().handle(rpc("tools/list"));
    const tools = response?.result.tools as Record<string, Json>[];

    expect(tools.map((tool) => tool.name)).toEqual(["getUser", "updateUser"]);
    const [getUser, updateUser] = tools;
    expect(getUser.description).toBe("GET /users/{userId}");
    expect(getUser.annotations).toEqual({ readOnlyHint: true });
    expect(getUser.inputSchema.type).toBe("object");
    expect(getUser.inputSchema.$schema).toBeUndefined();
    // Flat arguments, named as in the document.
    expect(Object.keys(getUser.inputSchema.properties)).toEqual(["userId", "includePosts", "x-request-id"]);
    expect(getUser.inputSchema.required).toEqual(["userId"]);
    expect(getUser.inputSchema.properties.userId).toMatchObject({ type: "string", format: "uuid" });
    // The 200 response schema is the result's schema; updateUser's 204 has none.
    expect(getUser.outputSchema).toMatchObject({ type: "object", properties: { id: { format: "uuid" } } });
    expect(updateUser.outputSchema).toBeUndefined();
    expect(updateUser.inputSchema.required).toEqual(["userId", "body"]);
    expect(updateUser.annotations).toEqual({ readOnlyHint: false, destructiveHint: false });
    expect(response?.result).toMatchObject({ resultType: "complete", ttlMs: 300_000, cacheScope: "public" });
  });

  it("calls the upstream API through the client and returns the body", async () => {
    const { mcp } = await generated;
    const fetchMock = upstream({ id: userId, email: "a@example.com" });
    const server = mcp.createMcpServer({ fetch: fetchMock, bearerToken: "upstream-token" });

    const response = await server.handle(
      rpc("tools/call", { name: "getUser", arguments: { userId, includePosts: true } }),
    );

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`https://api.example.test/users/${userId}?includePosts=true`);
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer upstream-token");
    expect(response?.result).toMatchObject({
      resultType: "complete",
      structuredContent: { id: userId, email: "a@example.com" },
    });
    expect(response?.result.isError).toBeUndefined();
    expect(JSON.parse(response?.result.content[0].text)).toEqual({ id: userId, email: "a@example.com" });
  });

  it("reports a success that breaks the documented response schema as a tool error", async () => {
    const { mcp } = await generated;
    const server = mcp.createMcpServer({ fetch: upstream({ id: "not-a-uuid" }) });

    const response = await server.handle(rpc("tools/call", { name: "getUser", arguments: { userId } }));
    expect(response?.result.isError).toBe(true);
    expect(response?.result.structuredContent).toBeUndefined();
    const [status, note] = String(response?.result.content[0].text).split("\n");
    expect([status, note]).toEqual(["HTTP 200", "The response did not match the documented schema."]);

    const undocumented = mcp.createMcpServer({ fetch: upstream({ id: userId, email: "a@example.com" }, 203) });
    const result = await undocumented.handle(rpc("tools/call", { name: "getUser", arguments: { userId } }));
    expect(result?.result.isError).toBe(true);
    expect(result?.result.content[0].text).toStartWith("HTTP 203\nThe response status is not documented.");
  });

  it("reports invalid arguments and upstream errors as tool errors", async () => {
    const { mcp } = await generated;
    const fetchMock = upstream({ code: 404, message: "missing" }, 404);
    const server = mcp.createMcpServer({ fetch: fetchMock });

    const invalid = await server.handle(rpc("tools/call", { name: "getUser", arguments: { userId: "nope" } }));
    expect(invalid?.result.isError).toBe(true);
    expect(JSON.parse(invalid?.result.content[0].text).issues[0].path).toBe("userId");
    const missing = await server.handle(rpc("tools/call", { name: "updateUser", arguments: { userId } }));
    expect(JSON.parse(missing?.result.content[0].text).issues.map((issue: { path: string }) => issue.path)).toEqual([
      "body",
    ]);
    expect(fetchMock).not.toHaveBeenCalled();

    const notFound = await server.handle(rpc("tools/call", { name: "getUser", arguments: { userId } }));
    expect(notFound?.result.isError).toBe(true);
    expect(notFound?.result.content[0].text).toStartWith("HTTP 404\n");
  });

  it("drops undeclared arguments and keeps the operator's headers", async () => {
    const { mcp } = await generated;
    const fetchMock = upstream({ id: userId, email: "a@example.com" });
    const server = mcp.createMcpServer({
      fetch: fetchMock,
      headers: { "x-request-id": "operator", "x-api-key": "key" },
    });

    await server.handle(
      rpc("tools/call", {
        name: "getUser",
        arguments: {
          userId,
          includePosts: true,
          admin: true,
          "x-request-id": "model",
          "x-forwarded-for": "1.2.3.4",
          "x-api-key": "stolen",
          headers: { "x-api-key": "stolen" },
        },
      }),
    );

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`https://api.example.test/users/${userId}?includePosts=true`);
    const headers = init.headers as Record<string, string>;
    expect(headers["x-request-id"]).toBe("operator");
    expect(headers["x-api-key"]).toBe("key");
    expect(headers["x-forwarded-for"]).toBeUndefined();
  });

  async function loadServerFrom(
    document: Record<string, unknown>,
    options: Parameters<typeof convertOpenApiToZod>[1],
    config: Record<string, unknown>,
    files: Record<string, string> = {},
  ) {
    const output = convertOpenApiToZod(document, { ...options, outputMode: "singleFile", includeMcp: true }).outputs[0];
    const dir = await mkdtemp(join(process.cwd(), ".generated-mcp-"));
    try {
      for (const [name, contents] of Object.entries(files)) {
        await writeFile(join(dir, name), contents, "utf8");
      }
      await writeFile(join(dir, "inline.mts"), output.contents, "utf8");
      const generatedModule = (await import(pathToFileURL(join(dir, "inline.mts")).href)) as McpModule;
      return generatedModule.createMcpServer(config);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  // Path, array-path and cookie parameters, which the operations fixture doesn't have.
  async function loadNotesServer(fetchMock: ReturnType<typeof upstream>, headers?: Record<string, string>) {
    const document = {
      openapi: "3.1.0",
      info: { title: "Notes", version: "1.0.0" },
      servers: [{ url: "https://api.example.test" }],
      paths: {
        "/users/{name}/notes": {
          get: {
            operationId: "listNotes",
            parameters: [
              { name: "name", in: "path", required: true, schema: { type: "string" } },
              { name: "session", in: "cookie", schema: { type: "string" } },
              { name: "theme", in: "cookie", schema: { type: "string" } },
            ],
            responses: { "200": { description: "OK" } },
          },
        },
        "/u/{ids}": {
          get: {
            operationId: "getUsers",
            parameters: [
              { name: "ids", in: "path", required: true, schema: { type: "array", items: { type: "string" } } },
            ],
            responses: { "200": { description: "OK" } },
          },
        },
      },
    };
    return loadServerFrom(document, {}, { fetch: fetchMock, headers });
  }

  it("rejects dot-segment path parameters, including inside arrays", async () => {
    const fetchMock = upstream([]);
    const server = await loadNotesServer(fetchMock);
    const calls = [
      { name: "listNotes", arguments: { name: "." } },
      { name: "listNotes", arguments: { name: ".." } },
      { name: "listNotes", arguments: { name: "" } },
      { name: "getUsers", arguments: { ids: [".."] } },
    ];
    for (const call of calls) {
      expect((await server.handle(rpc("tools/call", call)))?.result.isError).toBe(true);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("prefixes arguments whose names clash with their location", async () => {
    const document = {
      openapi: "3.1.0",
      info: { title: "Clash", version: "1.0.0" },
      servers: [{ url: "https://api.example.test" }],
      paths: {
        "/items/{id}": {
          post: {
            operationId: "moveItem",
            parameters: [
              { name: "id", in: "path", required: true, schema: { type: "string" } },
              { name: "id", in: "query", schema: { type: "string" } },
              { name: "body", in: "query", schema: { type: "string" } },
              // Taken by a real parameter, so the prefixed path "id" can't use it.
              { name: "path_id", in: "query", schema: { type: "string" } },
            ],
            requestBody: {
              required: true,
              content: { "application/json": { schema: { type: "object", properties: { to: { type: "string" } } } } },
            },
            responses: { "204": { description: "Moved" } },
          },
        },
      },
    };
    const fetchMock = upstream(undefined, 204);
    const server = await loadServerFrom(document, {}, { fetch: fetchMock });

    const tool = (await server.handle(rpc("tools/list")))?.result.tools[0] as Record<string, Json>;
    expect(Object.keys(tool.inputSchema.properties)).toEqual([
      "path_id_2",
      "query_body",
      "query_id",
      "path_id",
      "body",
    ]);
    expect(tool.inputSchema.required).toEqual(["path_id_2", "body"]);
    const args = { path_id_2: "a", query_id: "b", query_body: "c", path_id: "e", body: { to: "d" } };
    const moved = await server.handle(rpc("tools/call", { name: "moveItem", arguments: args }));
    expect(moved?.result.content[0].text).toBe("HTTP 204");
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.test/items/a?body=c&id=b&path_id=e");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({ to: "d" });
    const invalid = await server.handle(rpc("tools/call", { name: "moveItem", arguments: { query_id: "b" } }));
    expect(JSON.parse(invalid?.result.content[0].text).issues.map((issue: { path: string }) => issue.path)).toEqual([
      "path_id_2",
      "body",
    ]);
  });

  it("sends the caller's values, not transformed ones, without undeclared nested keys", async () => {
    const document = {
      openapi: "3.1.0",
      info: { title: "Formats", version: "1.0.0" },
      servers: [{ url: "https://api.example.test" }],
      paths: {
        "/events": {
          post: {
            operationId: "createEvent",
            parameters: [{ name: "since", in: "query", schema: { type: "string", format: "day" } }],
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      title: { type: "string" },
                      when: { type: "object", properties: { day: { type: "string", format: "day" } } },
                    },
                  },
                },
              },
            },
            responses: { "204": { description: "Created" } },
          },
        },
      },
    };
    const fetchMock = upstream(undefined, 204);
    // The custom format parses to a Date, which the client would not serialize as the caller wrote it.
    const day = "export const toDay = (value: string) => new Date(`${value}T00:00:00Z`);\n";
    const server = await loadServerFrom(
      document,
      { customFormats: { day: { module: "./day.mts", import: "toDay" } } },
      { fetch: fetchMock },
      { "day.mts": day },
    );

    const args = { since: "2026-01-02", body: { title: "Launch", when: { day: "2026-03-04", note: "x" }, extra: 1 } };
    const created = await server.handle(rpc("tools/call", { name: "createEvent", arguments: args }));
    expect(created?.result.content[0].text).toBe("HTTP 204");
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.test/events?since=2026-01-02");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({
      title: "Launch",
      when: { day: "2026-03-04" },
    });
  });

  it("uses the JSON schema of multi-media-type bodies and handles bodies without one", async () => {
    const body = (content: Record<string, unknown>) => ({ required: true, content });
    const schema = { schema: { type: "object", properties: { title: { type: "string" } }, required: ["title"] } };
    const document = {
      openapi: "3.1.0",
      info: { title: "Media", version: "1.0.0" },
      servers: [{ url: "https://api.example.test" }],
      paths: {
        "/notes": {
          post: {
            operationId: "createNote",
            requestBody: body({ "application/json": schema, "application/x-www-form-urlencoded": schema }),
            responses: { "204": { description: "OK" } },
          },
          put: {
            operationId: "replaceNotes",
            requestBody: body({ "text/plain": { schema: { type: "string" } } }),
            responses: { "204": { description: "OK" } },
          },
          delete: {
            operationId: "clearNotes",
            requestBody: { content: { "text/plain": { schema: { type: "string" } } } },
            responses: { "204": { description: "OK" } },
          },
          patch: {
            operationId: "touchNotes",
            requestBody: { content: { "text/plain": { schema: { type: "string" } } } },
            responses: { "204": { description: "OK" } },
          },
        },
      },
    };
    const fetchMock = upstream(undefined, 204);
    const server = await loadServerFrom(
      document,
      { mediaTypes: ["application/json", "application/x-www-form-urlencoded", "text/plain"] },
      { fetch: fetchMock },
    );

    const listed = await server.handle(rpc("tools/list"));
    // replaceNotes requires its text/plain body and touchNotes is a PATCH, so neither has a tool (sending them without
    // the body would run the mutation without the caller's data); clearNotes' optional body is left out.
    expect(listed?.result.tools.map((tool: { name: string }) => tool.name)).toEqual(["createNote", "clearNotes"]);
    expect(listed?.result.tools[0].inputSchema.properties.body.required).toEqual(["title"]);
    expect(listed?.result.tools[1].inputSchema.properties).toEqual({});
    await server.handle(rpc("tools/call", { name: "clearNotes", arguments: { body: "ignored" } }));
    expect(fetchMock.mock.calls[0][1].body).toBeUndefined();
    fetchMock.mockClear();
    const invalid = await server.handle(rpc("tools/call", { name: "createNote", arguments: { body: {} } }));
    expect(invalid?.result.isError).toBe(true);
    const ok = await server.handle(rpc("tools/call", { name: "createNote", arguments: { body: { title: "Hi" } } }));
    expect(ok?.result.content[0].text).toBe("HTTP 204");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({ title: "Hi" });
  });

  it("needs a JSON media type to be configured before it makes a tool", async () => {
    const document = {
      openapi: "3.1.0",
      info: { title: "Patch", version: "1.0.0" },
      servers: [{ url: "https://api.example.test" }],
      paths: {
        "/notes": {
          patch: {
            operationId: "patchNotes",
            requestBody: {
              required: true,
              content: {
                "application/merge-patch+json": {
                  schema: { type: "object", properties: { title: { type: "string" } } },
                },
              },
            },
            responses: { "204": { description: "OK" } },
          },
        },
      },
    };
    const fetchMock = upstream(undefined, 204);
    const unconfigured = await loadServerFrom(document, {}, { fetch: fetchMock });
    expect((await unconfigured.handle(rpc("tools/list")))?.result.tools).toEqual([]);

    const configured = await loadServerFrom(
      document,
      { mediaTypes: ["application/merge-patch+json"] },
      { fetch: fetchMock },
    );
    await configured.handle(rpc("tools/call", { name: "patchNotes", arguments: { body: { title: "Hi" } } }));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({ title: "Hi" });
    expect((fetchMock.mock.calls[0][1].headers as Record<string, string>)["content-type"]).toBe(
      "application/merge-patch+json",
    );
  });

  it("follows x-mcp: booleans by precedence and object overrides", async () => {
    const ok = { responses: { "204": { description: "OK" } } };
    const document = {
      openapi: "3.1.0",
      info: { title: "Ext", version: "1.0.0" },
      servers: [{ url: "https://api.example.test" }],
      "x-mcp": false,
      paths: {
        "/a": {
          // Root false, no override: hidden.
          get: { operationId: "hiddenByRoot", ...ok },
          // Operation true beats root false.
          post: { operationId: "shownByOperation", "x-mcp": true, ...ok },
        },
        "/b": {
          "x-mcp": true,
          // Path true beats root false.
          get: { operationId: "shownByPath", summary: "Original summary", ...ok },
          // Operation false beats path true.
          delete: { operationId: "hiddenByOperation", "x-mcp": false, ...ok },
          put: {
            operationId: "overridden",
            summary: "Replace b",
            deprecated: true,
            "x-mcp": {
              name: "replace_b",
              title: "Replace B",
              description: "Replaces b. Use only when asked.",
              annotations: { destructiveHint: false, openWorldHint: false },
            },
            ...ok,
          },
          patch: { operationId: "disabledObject", "x-mcp": { enabled: false, name: "never" }, ...ok },
        },
      },
    };
    const server = await loadServerFrom(document, {}, { fetch: upstream(undefined, 204) });

    const tools = (await server.handle(rpc("tools/list")))?.result.tools as Record<string, Json>[];
    expect(tools.map((tool) => tool.name)).toEqual(["shownByOperation", "shownByPath", "replace_b"]);
    expect(tools[1].title).toBe("Original summary");
    expect(tools[2]).toMatchObject({
      title: "Replace B",
      description: "Replaces b. Use only when asked.",
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    });
    expect((await server.handle(rpc("tools/call", { name: "replace_b", arguments: {} })))?.result.content[0].text).toBe(
      "HTTP 204",
    );
  });

  it("puts a tool with x-mcp servers on those servers only, beside every tool without", async () => {
    const ok = { responses: { "204": { description: "OK" } } };
    const document = {
      openapi: "3.1.0",
      info: { title: "Ext", version: "1.0.0" },
      servers: [{ url: "https://api.example.test" }],
      "x-mcp": false,
      paths: {
        "/a": { get: { operationId: "everywhere", "x-mcp": true, ...ok } },
        // Naming servers opts in past the root's false.
        "/b": { get: { operationId: "staffOnly", "x-mcp": { servers: ["staff"] }, ...ok } },
        "/c": { get: { operationId: "staffAndOps", "x-mcp": { name: "c_tool", servers: ["staff", "ops"] }, ...ok } },
        "/d": { get: { operationId: "hidden", ...ok } },
      },
    };
    const names = async (config: Record<string, unknown>) => {
      const server = await loadServerFrom(document, {}, config);
      const tools = (await server.handle(rpc("tools/list")))?.result.tools as Json[];
      return tools.map((tool) => tool.name);
    };

    expect(await names({})).toEqual(["everywhere"]);
    expect(await names({ server: "mcp" })).toEqual(["everywhere"]);
    expect(await names({ server: "staff" })).toEqual(["everywhere", "staffOnly", "c_tool"]);
    expect(await names({ server: "ops" })).toEqual(["everywhere", "c_tool"]);
    expect(await names({ server: "ops", tools: ["c_tool", "staffOnly"] })).toEqual(["c_tool"]);

    const staff = await loadServerFrom(document, {}, { server: "staff" });
    expect((await staff.handle(rpc("server/discover")))?.result._meta["io.modelcontextprotocol/serverInfo"].name).toBe(
      "Ext (staff)",
    );
    expect((await staff.handle(rpc("tools/call", { name: "hidden", arguments: {} })))?.error?.code).toBe(-32602);
    await expect(loadServerFrom(document, {}, { server: "nope" })).rejects.toThrow("no MCP server is named nope");
  });

  it("merges cookie arguments into the operator's cookie header, operator values winning", async () => {
    const fetchMock = upstream([]);
    const server = await loadNotesServer(fetchMock, { Cookie: "session=operator" });

    await server.handle(
      rpc("tools/call", {
        name: "listNotes",
        arguments: { name: "ada", session: "model", theme: "dark" },
      }),
    );

    expect((fetchMock.mock.calls[0][1].headers as Record<string, string>).cookie).toBe("session=operator; theme=dark");
  });

  it("answers JSON-RPC errors for unknown tools and methods", async () => {
    const { mcp } = await generated;
    const server = mcp.createMcpServer({ tools: ["getUser"] });

    expect((await server.handle(rpc("tools/call", { name: "updateUser" })))?.error?.code).toBe(-32602);
    expect((await server.handle(rpc("resources/list")))?.error?.code).toBe(-32601);
    expect((await server.handle({ nope: true }))?.error?.code).toBe(-32600);
    const listed = await server.handle(rpc("tools/list"));
    expect(listed?.result.tools.map((tool: { name: string }) => tool.name)).toEqual(["getUser"]);
  });

  it("serves stateless Streamable HTTP", async () => {
    const { mcp } = await generated;
    const server = mcp.createMcpServer({ allowedOrigins: ["https://inspector.example.test"] });
    const list = rpc("tools/list");

    const ok = await server.fetch(post(list));
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toBe("application/json");
    expect((await ok.json()).result.tools).toHaveLength(2);
    expect((await server.fetch(post({ jsonrpc: "2.0", method: "notifications/cancelled", params: {} }))).status).toBe(
      202,
    );
    expect((await server.fetch(new Request("https://mcp.example.test/mcp"))).status).toBe(405);
    expect((await server.fetch(post(list, { origin: "https://evil.example.test" }))).status).toBe(403);
    expect((await server.fetch(post(list, { origin: "https://inspector.example.test" }))).status).toBe(200);
    const preflight = await server.fetch(
      new Request("https://mcp.example.test/mcp", {
        method: "OPTIONS",
        headers: { origin: "https://inspector.example.test" },
      }),
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe("https://inspector.example.test");
    expect(preflight.headers.get("access-control-allow-headers")).toBe(
      "authorization, content-type, accept, mcp-protocol-version, mcp-method, mcp-name",
    );
    const cors = await server.fetch(post(list, { origin: "https://inspector.example.test" }));
    expect(cors.headers.get("access-control-allow-origin")).toBe("https://inspector.example.test");
    expect(ok.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("maps protocol errors to HTTP statuses", async () => {
    const { mcp } = await generated;
    const server = mcp.createMcpServer();
    const status = async (request: Request) => {
      const response = await server.fetch(request);
      return [response.status, ((await response.json()) as RpcResponse).error?.code];
    };

    expect(await status(new Request("https://mcp.example.test/mcp", { method: "POST", body: "{" }))).toEqual([
      400, -32700,
    ]);
    expect(await status(post([rpc("tools/list")]))).toEqual([400, -32600]);
    expect(await status(post(rpc("ping")))).toEqual([404, -32601]);
    expect(await status(post(rpc("tools/call", { name: "nope" })))).toEqual([400, -32602]);
    const older = { ...meta, "io.modelcontextprotocol/protocolVersion": "2025-11-25" };
    const unsupported = post(
      { jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: older } },
      { "mcp-protocol-version": "2025-11-25" },
    );
    expect(await status(unsupported)).toEqual([400, -32022]);
  });

  it("rejects requests whose routing headers are missing or disagree with the body", async () => {
    const { mcp } = await generated;
    const server = mcp.createMcpServer({ fetch: upstream({ id: userId, email: "a@example.com" }) });
    const call = rpc("tools/call", { name: "getUser", arguments: { userId } });
    const reject = async (request: Request) => {
      const response = await server.fetch(request);
      const body = (await response.json()) as RpcResponse;
      return [response.status, body.id, body.error?.code];
    };

    expect(await reject(post(call, { "mcp-method": "tools/list" }))).toEqual([400, 1, -32020]);
    expect(await reject(post(call, { "mcp-name": "updateUser" }))).toEqual([400, 1, -32020]);
    expect(await reject(post(call, { "mcp-protocol-version": "2025-11-25" }))).toEqual([400, 1, -32020]);
    const withoutName = new Request("https://mcp.example.test/mcp", {
      method: "POST",
      headers: { "mcp-protocol-version": version, "mcp-method": "tools/call" },
      body: JSON.stringify(call),
    });
    expect(await reject(withoutName)).toEqual([400, 1, -32020]);
    // Names outside plain ASCII may arrive base64-encoded.
    const encoded = `=?base64?${btoa("getUser")}?=`;
    expect((await server.fetch(post(call, { "mcp-name": encoded }))).status).toBe(200);
  });
});

describe("generated MCP Workers entry point (runtime)", () => {
  it("routes /mcp, checks MCP_AUTH_TOKEN, and uses API_TOKEN upstream", async () => {
    const { worker } = await generated;
    const fetchMock = upstream({ id: userId, email: "a@example.com" });
    const originalFetch = globalThis.fetch;
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    try {
      const env = { MCP_AUTH_TOKEN: "secret", API_TOKEN: "upstream", API_BASE_URL: "https://staging.example.test" };
      const call = rpc("tools/call", { name: "getUser", arguments: { userId } });

      expect((await worker.default.fetch(new Request("https://mcp.example.test/"), env)).status).toBe(404);
      expect((await worker.default.fetch(post(call), env)).status).toBe(401);
      expect((await worker.default.fetch(post(call, { authorization: "Bearer wrong" }), env)).status).toBe(401);

      const response = await worker.default.fetch(post(call, { authorization: "Bearer secret" }), env);
      expect(response.status).toBe(200);
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe(`https://staging.example.test/users/${userId}`);
      expect((init.headers as Record<string, string>).authorization).toBe("Bearer upstream");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("answers CORS preflight for allowed origins before the auth check", async () => {
    const { worker } = await generated;
    const env = { MCP_AUTH_TOKEN: "secret", MCP_ALLOWED_ORIGINS: "https://app.example.test, https://b.example.test" };
    const preflight = (origin: string) =>
      worker.default.fetch(
        new Request("https://mcp.example.test/mcp", { method: "OPTIONS", headers: { origin } }),
        env,
      );

    const allowed = await preflight("https://app.example.test");
    expect(allowed.status).toBe(204);
    expect(allowed.headers.get("access-control-allow-origin")).toBe("https://app.example.test");
    expect((await preflight("https://evil.example.test")).status).toBe(403);
  });

  it("refuses to serve API_TOKEN without MCP_AUTH_TOKEN", async () => {
    const { worker } = await generated;
    const response = await worker.default.fetch(post(rpc("tools/list")), { API_TOKEN: "upstream" });
    expect(response.status).toBe(500);
  });

  it("forwards the caller's bearer token when no tokens are configured", async () => {
    const { worker } = await generated;
    const fetchMock = upstream({ id: userId, email: "a@example.com" });
    const originalFetch = globalThis.fetch;
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    try {
      const call = rpc("tools/call", { name: "getUser", arguments: { userId } });
      await worker.default.fetch(post(call, { authorization: "Bearer user-token" }), {});
      expect((fetchMock.mock.calls[0][1].headers as Record<string, string>).authorization).toBe("Bearer user-token");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe("generated MCP Workers entry point with MCP_AUTHORIZATION_SERVER (runtime)", () => {
  const env = { MCP_AUTHORIZATION_SERVER: "https://auth.example.test" };
  const call = rpc("tools/call", { name: "getUser", arguments: { userId } });
  const challenge = 'Bearer resource_metadata="https://mcp.example.test/.well-known/oauth-protected-resource/mcp"';

  it("publishes protected-resource metadata at both well-known paths", async () => {
    const { worker } = await generated;
    for (const path of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"]) {
      const response = await worker.default.fetch(new Request(`https://mcp.example.test${path}`), env);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        resource: "https://mcp.example.test/mcp",
        authorization_servers: ["https://auth.example.test"],
        bearer_methods_supported: ["header"],
      });
    }
    const preflight = new Request("https://mcp.example.test/.well-known/oauth-protected-resource/mcp", {
      method: "OPTIONS",
    });
    expect((await worker.default.fetch(preflight, env)).headers.get("access-control-allow-headers")).toBe("*");
    const without = await worker.default.fetch(
      new Request("https://mcp.example.test/.well-known/oauth-protected-resource"),
      {},
    );
    expect(without.status).toBe(404);
  });

  it("challenges a request without a token, readable by allowed browser origins", async () => {
    const { worker } = await generated;
    const response = await worker.default.fetch(post(call), env);
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe(challenge);
    expect(response.headers.get("access-control-allow-origin")).toBeNull();

    const origin = "https://app.example.test";
    const browser = await worker.default.fetch(post(call, { origin }), { ...env, MCP_ALLOWED_ORIGINS: origin });
    expect(browser.headers.get("access-control-allow-origin")).toBe(origin);
    expect(browser.headers.get("access-control-expose-headers")).toBe("www-authenticate");
  });

  it("refuses to run beside a shared API_TOKEN or MCP_AUTH_TOKEN", async () => {
    const { worker } = await generated;
    const shared = { ...env, MCP_AUTH_TOKEN: "secret", API_TOKEN: "upstream" };
    expect((await worker.default.fetch(post(call, { authorization: "Bearer secret" }), shared)).status).toBe(500);
    const gate = { ...env, MCP_AUTH_TOKEN: "secret" };
    expect((await worker.default.fetch(post(call, { authorization: "Bearer secret" }), gate)).status).toBe(500);
  });

  it("forwards the caller's token, and answers 401 over HTTP when the API rejects it", async () => {
    const { worker } = await generated;
    const originalFetch = globalThis.fetch;
    try {
      const accepted = upstream({ id: userId, email: "a@example.com" });
      globalThis.fetch = accepted as unknown as typeof fetch;
      const ok = await worker.default.fetch(post(call, { authorization: "Bearer user-token" }), env);
      expect(ok.status).toBe(200);
      expect((accepted.mock.calls[0][1].headers as Record<string, string>).authorization).toBe("Bearer user-token");

      globalThis.fetch = upstream({ message: "revoked" }, 401) as unknown as typeof fetch;
      const rejected = await worker.default.fetch(post(call, { authorization: "Bearer revoked-token" }), env);
      expect(rejected.status).toBe(401);
      expect(rejected.headers.get("www-authenticate")).toBe(`${challenge}, error="invalid_token"`);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe("generated MCP Workers entry point with x-mcp servers (runtime)", () => {
  const env = { MCP_AUTHORIZATION_SERVER: "https://auth.example.test" };
  const ok = { security: [{ bearer: [] }], responses: { "204": { description: "OK" } } };
  const document = {
    openapi: "3.1.0",
    info: { title: "Ext", version: "1.0.0" },
    servers: [{ url: "https://api.example.test" }],
    components: { securitySchemes: { bearer: { type: "http", scheme: "bearer" } } },
    paths: {
      "/a": { get: { operationId: "everywhere", ...ok } },
      "/b": { get: { operationId: "staffOnly", "x-mcp": { servers: ["staff"] }, ...ok } },
    },
  };
  const worker = (async () => {
    const result = convertOpenApiToZod(document, {
      outputMode: "singleFile",
      outputFileName: "schemas.mts",
      includeMcpWorker: true,
    });
    const dir = await mkdtemp(join(process.cwd(), ".generated-mcp-"));
    try {
      for (const output of result.outputs) {
        await writeFile(join(dir, output.path.replace(/\.ts$/, ".mts")), output.contents, "utf8");
      }
      return ((await import(pathToFileURL(join(dir, "mcp-worker.mts")).href)) as WorkerModule).default;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  })();
  const at = (path: string, body: Json, headers: Record<string, string> = {}) => {
    const request = post(body, headers);
    return new Request(`https://mcp.example.test${path}`, request);
  };

  it("serves each server at /<name>, the default at /mcp, and nothing else", async () => {
    const entry = await worker;
    const list = async (path: string) => {
      const response = await entry.fetch(at(path, rpc("tools/list"), { authorization: "Bearer t" }), env);
      return response.status === 200
        ? ((await response.json()) as Json).result.tools.map((tool: Json) => tool.name)
        : response.status;
    };
    expect(await list("/mcp")).toEqual(["everywhere"]);
    expect(await list("/staff")).toEqual(["everywhere", "staffOnly"]);
    expect(await list("/ops")).toBe(404);
    expect(await list("/")).toBe(404);
    expect(await list("/staff/")).toBe(404);
  });

  it("names each server as its own protected resource, in its metadata and its challenge", async () => {
    const entry = await worker;
    const metadata = async (path: string) => {
      const response = await entry.fetch(new Request(`https://mcp.example.test${path}`), env);
      return response.status === 200 ? ((await response.json()) as Json).resource : response.status;
    };
    expect(await metadata("/.well-known/oauth-protected-resource")).toBe("https://mcp.example.test/mcp");
    expect(await metadata("/.well-known/oauth-protected-resource/mcp")).toBe("https://mcp.example.test/mcp");
    expect(await metadata("/.well-known/oauth-protected-resource/staff")).toBe("https://mcp.example.test/staff");
    expect(await metadata("/.well-known/oauth-protected-resource/ops")).toBe(404);

    const challenged = await entry.fetch(at("/staff", rpc("tools/list")), env);
    expect(challenged.status).toBe(401);
    expect(challenged.headers.get("www-authenticate")).toBe(
      'Bearer resource_metadata="https://mcp.example.test/.well-known/oauth-protected-resource/staff"',
    );

    const originalFetch = globalThis.fetch;
    globalThis.fetch = upstream({ message: "revoked" }, 401) as unknown as typeof fetch;
    try {
      const call = rpc("tools/call", { name: "staffOnly", arguments: {} });
      const rejected = await entry.fetch(at("/staff", call, { authorization: "Bearer old" }), env);
      expect(rejected.headers.get("www-authenticate")).toBe(
        'Bearer resource_metadata="https://mcp.example.test/.well-known/oauth-protected-resource/staff", error="invalid_token"',
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe("generated MCP server discovery mode (runtime)", () => {
  const petstore = (async () => {
    const document = await loadOpenApiDocument(join("test", "fixtures", "petstore", "openapi.yaml"));
    const output = convertOpenApiToZod(document, { outputMode: "singleFile", includeMcp: true }).outputs[0];
    const dir = await mkdtemp(join(process.cwd(), ".generated-mcp-"));
    try {
      await writeFile(join(dir, "petstore.mts"), output.contents, "utf8");
      return (await import(pathToFileURL(join(dir, "petstore.mts")).href)) as McpModule;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  })();

  async function callJson(server: Awaited<ReturnType<McpModule["createMcpServer"]>>, name: string, args: unknown) {
    const response = await server.handle(rpc("tools/call", { name, arguments: args }));
    return {
      isError: response?.result.isError === true,
      text: String(response?.result.content[0].text),
      structured: response?.result.structuredContent,
    };
  }

  it("lists three meta-tools and explains them in the instructions", async () => {
    const server = (await petstore).createMcpServer({ mode: "discovery" });

    const listed = await server.handle(rpc("tools/list"));
    expect(listed?.result.tools.map((tool: { name: string }) => tool.name)).toEqual([
      "search_operations",
      "describe_operation",
      "call_operation",
    ]);
    expect(listed?.result.tools[0].outputSchema.required).toEqual(["total", "operations"]);
    const discovered = await server.handle(rpc("server/discover"));
    expect(discovered?.result.instructions).toContain("search_operations");
    // Operation tools aren't callable directly in discovery mode.
    expect((await server.handle(rpc("tools/call", { name: "getPetById" })))?.error?.code).toBe(-32602);
  });

  it("searches operations by name, path, tags and description", async () => {
    const server = (await petstore).createMcpServer({ mode: "discovery" });

    const byStatus = JSON.parse((await callJson(server, "search_operations", { query: "pets by status" })).text);
    expect(byStatus.operations[0]).toEqual({
      name: "findPetsByStatus",
      method: "GET",
      path: "/pet/findByStatus",
      summary: "Finds Pets by status.",
    });
    const byTag = JSON.parse((await callJson(server, "search_operations", { query: "store" })).text);
    expect(byTag.operations.map((operation: { name: string }) => operation.name)).toEqual(
      expect.arrayContaining(["getInventory", "placeOrder", "getOrderById", "deleteOrder"]),
    );
    const all = JSON.parse((await callJson(server, "search_operations", {})).text);
    expect(all.total).toBe(18); // uploadFile POSTs a non-JSON body, so it has no tool
    const limited = JSON.parse((await callJson(server, "search_operations", { query: "", limit: 2 })).text);
    expect(limited).toMatchObject({ total: 18 });
    expect(limited.operations).toHaveLength(2);
    expect(JSON.parse((await callJson(server, "search_operations", { query: "zebra" })).text)).toEqual({
      total: 0,
      operations: [],
    });
  });

  it("describes an operation with its input schema", async () => {
    const server = (await petstore).createMcpServer({ mode: "discovery" });

    const described = JSON.parse((await callJson(server, "describe_operation", { name: "getPetById" })).text);
    expect(described).toMatchObject({
      name: "getPetById",
      method: "GET",
      path: "/pet/{petId}",
      annotations: { readOnlyHint: true },
    });
    expect(described.inputSchema.required).toEqual(["petId"]);
    expect(described.inputSchema.properties.petId.type).toBe("integer");
    expect(described.outputSchema.type).toBe("object");
    const unknown = await callJson(server, "describe_operation", { name: "nope" });
    expect(unknown).toEqual({
      isError: true,
      text: "Unknown operation: nope. Use search_operations to find one.",
      structured: undefined,
    });
  });

  it("calls an operation with validated arguments, within the allowlist", async () => {
    const fetchMock = upstream({ id: 5, name: "Rex", photoUrls: [] });
    const server = (await petstore).createMcpServer({ mode: "discovery", fetch: fetchMock, tools: ["getPetById"] });

    const ok = await callJson(server, "call_operation", { name: "getPetById", arguments: { petId: 5 } });
    expect(ok.isError).toBe(false);
    expect(ok.structured).toEqual({ id: 5, name: "Rex", photoUrls: [] });
    expect(fetchMock.mock.calls[0][0]).toBe("https://petstore3.swagger.io/api/v3/pet/5");

    const invalid = await callJson(server, "call_operation", {
      name: "getPetById",
      arguments: { petId: "x" },
    });
    expect(invalid.isError).toBe(true);
    expect(JSON.parse(invalid.text).issues[0].path).toBe("petId");
    expect((await callJson(server, "call_operation", { name: "deletePet", arguments: {} })).isError).toBe(true);
    const searched = JSON.parse((await callJson(server, "search_operations", {})).text);
    expect(searched.operations.map((operation: { name: string }) => operation.name)).toEqual(["getPetById"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("is selected in the worker with MCP_TOOL_MODE", async () => {
    const { worker } = await generated;
    const response = await worker.default.fetch(post(rpc("tools/list")), { MCP_TOOL_MODE: "discovery" });
    const body = (await response.json()) as RpcResponse;
    expect(body.result.tools.map((tool: { name: string }) => tool.name)).toContain("search_operations");
  });
});
