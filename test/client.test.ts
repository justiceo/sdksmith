import { describe, expect, it, vi } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { convertOpenApiToZod } from "../src/index.js";
import { loadOpenApiDocument } from "../src/loader.js";

type LooseClient = Record<string, (input?: unknown) => Promise<unknown>>;
interface GeneratedClientModule {
  createClient: (config: Record<string, unknown>) => LooseClient;
  ClientError: new (...args: never[]) => Error & { status: number; operationId?: string; error: unknown };
  getUser: (
    config: { baseUrl: string; fetch: typeof fetch },
    input?: unknown,
    options?: unknown,
  ) => Promise<{ success: boolean; status: number; data: unknown; error?: unknown; issues?: unknown }>;
  updateUser: (
    config: { baseUrl: string; fetch: typeof fetch },
    input?: unknown,
  ) => Promise<{ success: boolean; status: number; data: unknown; error?: unknown; issues?: unknown }>;
}

async function loadGeneratedClient(clientValidation: "full" | "none" = "full"): Promise<GeneratedClientModule> {
  const document = await loadOpenApiDocument(join("test", "fixtures", "operations", "openapi.yaml"));
  const result = convertOpenApiToZod(document, { outputMode: "singleFile", includeClient: true, clientValidation });
  // Inside the project tree, so the generated bare "zod" import resolves from node_modules.
  const dir = await mkdtemp(join(process.cwd(), ".generated-client-"));
  const file = join(dir, "generated-client.mts");
  await writeFile(file, result.outputs[0].contents, "utf8");
  const generatedModule = (await import(pathToFileURL(file).href)) as GeneratedClientModule;
  await rm(dir, { recursive: true, force: true });
  return generatedModule;
}

describe("generated client SDK (runtime)", () => {
  it("builds the URL/query/headers and validates a successful response", async () => {
    const { getUser } = await loadGeneratedClient();
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe("https://api.example.test/users/3fa85f64-5717-4562-b3fc-2c963f66afa6?includePosts=true");
      expect((init.headers as Record<string, string>)["x-request-id"]).toBe("abc");
      return new Response(JSON.stringify({ id: "3fa85f64-5717-4562-b3fc-2c963f66afa6", email: "a@example.com" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    const result = await getUser(
      { baseUrl: "https://api.example.test", fetch: fetchMock as unknown as typeof fetch },
      {
        params: { userId: "3fa85f64-5717-4562-b3fc-2c963f66afa6" },
        query: { includePosts: true },
        headers: { "x-request-id": "abc" },
      },
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.success).toBe(true);
    expect(result.status).toBe(200);
    expect(result.data).toEqual({ id: "3fa85f64-5717-4562-b3fc-2c963f66afa6", email: "a@example.com" });
  });

  it("serializes the JSON request body and parses a no-content response", async () => {
    const { updateUser } = await loadGeneratedClient();
    let capturedBody: string | undefined;
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      capturedBody = init.body as string;
      expect(init.method).toBe("POST");
      expect((init.headers as Record<string, string>)["content-type"]).toBe("application/json");
      return new Response(null, { status: 204 });
    });

    const result = await updateUser(
      { baseUrl: "https://api.example.test", fetch: fetchMock as unknown as typeof fetch },
      {
        params: { userId: "3fa85f64-5717-4562-b3fc-2c963f66afa6" },
        body: { id: "3fa85f64-5717-4562-b3fc-2c963f66afa6", email: "a@example.com" },
      },
    );

    expect(JSON.parse(capturedBody!)).toEqual({
      id: "3fa85f64-5717-4562-b3fc-2c963f66afa6",
      email: "a@example.com",
    });
    expect(result.success).toBe(true);
    expect(result.status).toBe(204);
  });

  it("reports a validation failure when the response does not match its schema", async () => {
    const { getUser } = await loadGeneratedClient();
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ id: "not-a-uuid" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );

    const result = await getUser(
      { baseUrl: "https://api.example.test", fetch: fetchMock as unknown as typeof fetch },
      { params: { userId: "3fa85f64-5717-4562-b3fc-2c963f66afa6" } },
    );

    expect(result.success).toBe(false);
    expect(result.status).toBe(200);
    expect(result.issues).toBeDefined();
    expect((result.issues as unknown[]).length).toBeGreaterThan(0);
  });

  it("reports a documented error response as a failure carrying its parsed body", async () => {
    const { getUser } = await loadGeneratedClient();
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ message: "boom" }), {
          status: 500,
          headers: { "content-type": "application/json" },
        }),
    );

    const result = await getUser(
      { baseUrl: "https://api.example.test", fetch: fetchMock as unknown as typeof fetch },
      { params: { userId: "3fa85f64-5717-4562-b3fc-2c963f66afa6" } },
    );

    expect(result.status).toBe(500);
    expect(result.success).toBe(false);
    expect(result.data).toEqual({ message: "boom" });
    expect(result.error).toEqual({ message: "boom" });
    expect(result.issues).toBeUndefined();
  });

  it("reports failure when no response status matches", async () => {
    const { updateUser } = await loadGeneratedClient();
    const fetchMock = vi.fn(async () => new Response(null, { status: 404 }));

    const result = await updateUser(
      { baseUrl: "https://api.example.test", fetch: fetchMock as unknown as typeof fetch },
      { params: { userId: "3fa85f64-5717-4562-b3fc-2c963f66afa6" }, body: { id: "x", email: "a@example.com" } },
    );

    expect(result.success).toBe(false);
    expect(result.status).toBe(404);
    expect(result.issues).toBeUndefined();
  });

  it("runs onRequest with the operation and its headers, and sends credentials", async () => {
    const { createClient } = await loadGeneratedClient();
    let seen: RequestInit | undefined;
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      seen = init;
      return new Response(null, { status: 204 });
    });
    const operations: string[] = [];
    const client = createClient({
      baseUrl: "https://api.example.test",
      fetch: fetchMock,
      credentials: "include",
      onRequest: ({ operation, headers }: { operation: { operationId: string }; headers: Headers }) => {
        operations.push(operation.operationId);
        headers.set("x-act-as", "u1");
      },
    });
    await client.updateUser({ params: { userId }, body: { id: userId, email: "a@example.com" } });
    expect(operations).toEqual(["updateUser"]);
    expect((seen!.headers as Record<string, string>)["x-act-as"]).toBe("u1");
    expect(seen?.credentials).toBe("include");
  });

  it("runs onResponse with the result", async () => {
    const { createClient } = await loadGeneratedClient();
    const statuses: number[] = [];
    const client = createClient({
      baseUrl: "https://api.example.test",
      fetch: async () => new Response(null, { status: 401 }),
      onResponse: ({ result }: { result: { status: number } }) => {
        statuses.push(result.status);
      },
    });
    await client.updateUser({ params: { userId }, body: { id: userId, email: "a@example.com" } });
    expect(statuses).toEqual([401]);
  });

  it("returns the data, or throws a ClientError, with throwOnError", async () => {
    const { createClient, ClientError } = await loadGeneratedClient();
    const ok = createClient({
      baseUrl: "https://api.example.test",
      throwOnError: true,
      fetch: async () => json({ id: userId, email: "a@example.com" }),
    });
    expect(await ok.getUser({ params: { userId } })).toEqual({ id: userId, email: "a@example.com" });

    const failing = createClient({
      baseUrl: "https://api.example.test",
      throwOnError: true,
      fetch: async () => json({ message: "nope" }, 404),
    });
    const error = await failing.getUser({ params: { userId } }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ClientError);
    expect((error as InstanceType<typeof ClientError>).status).toBe(404);
    expect((error as InstanceType<typeof ClientError>).operationId).toBe("getUser");
    expect((error as InstanceType<typeof ClientError>).error).toEqual({ message: "nope" });
  });

  it("validates nothing without validation, and still tells success from failure", async () => {
    const { getUser } = await loadGeneratedClient("none");
    const config = {
      baseUrl: "https://api.example.test",
      fetch: (async () => json({ id: "not-a-uuid" })) as unknown as typeof fetch,
    };
    const result = await getUser(config, { params: { userId } });
    expect(result.success).toBe(true);
    expect(result.data).toEqual({ id: "not-a-uuid" });

    const failure = await getUser(
      { ...config, fetch: (async () => json({ message: "x" }, 500)) as unknown as typeof fetch },
      { params: { userId } },
    );
    expect(failure.success).toBe(false);
    expect(failure.error).toEqual({ message: "x" });
  });
});

const userId = "3fa85f64-5717-4562-b3fc-2c963f66afa6";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
