import { beforeAll, describe, expect, it, vi } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { convertOpenApiToZod } from "../src/index.js";
import { loadOpenApiDocument } from "../src/loader.js";
import { compileGenerated, generated } from "./generated.js";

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

  it("types a call as a ClientResult, and as the data only when throwOnError is true", async () => {
    const document = await loadOpenApiDocument(join("test", "fixtures", "operations", "openapi.yaml"));
    await compileGenerated(
      document,
      { includeClient: true },
      `import { createClient, getUser } from "./api/client";
const config = { baseUrl: "https://api.example.test" };
const input = { params: { userId: "1" } };
const result = await createClient(config).getUser(input);
if (result.success) {
  result.data.email satisfies string;
} else {
  result.error?.message satisfies string | undefined;
}
const off = await getUser({ ...config, throwOnError: false }, input);
off.success satisfies boolean;
const user: { email: string } = await createClient({ ...config, throwOnError: true }).getUser(input);
const either = await createClient(config as { baseUrl: string; throwOnError?: boolean }).getUser(input);
// @ts-expect-error With throwOnError a boolean, the call may have returned the data.
either.success;
`,
    );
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

const retryDocument = {
  openapi: "3.1.0",
  info: { title: "Retry", version: "1.0.0" },
  paths: {
    "/things": {
      get: { operationId: "listThings", responses: { 200: { description: "ok" }, 503: { description: "busy" } } },
      post: { operationId: "createThing", responses: { 201: { description: "created" } } },
    },
    "/payments": {
      post: {
        operationId: "createPayment",
        parameters: [{ name: "Idempotency-Key", in: "header", schema: { type: "string" } }],
        responses: { 201: { description: "created" } },
      },
    },
  },
};

type Call = (config: object, input?: object, options?: object) => Promise<{ success: boolean; status: number }>;
type RetryClient = Record<"listThings" | "createThing" | "createPayment", Call>;

/** A fetch that answers with each of `answers` in turn, and keeps what it was sent. */
function answering(...answers: (Response | Error)[]) {
  const sent: Record<string, string>[] = [];
  const fetch = async (_url: string, init: RequestInit) => {
    sent.push(init.headers as Record<string, string>);
    const answer = answers[sent.length - 1] ?? new Response(null, { status: 500 });
    if (answer instanceof Error) {
      throw answer;
    }
    return answer;
  };
  return { sent, config: { baseUrl: "https://api.example.test", fetch, retry: { attempts: 2, delay: 1 } } };
}

function status(code: number, headers?: Record<string, string>): Response {
  return new Response(null, { status: code, headers });
}

describe("generated client SDK (retries)", () => {
  let client: RetryClient;
  beforeAll(async () => {
    client = await generated(retryDocument, { includeClient: true });
  });

  it("sends once unless told to retry", async () => {
    const { sent, config } = answering(status(503), status(200));
    const result = await client.listThings({ ...config, retry: undefined });
    expect(result.status).toBe(503);
    expect(sent).toHaveLength(1);

    const second = answering(status(503), status(200));
    expect((await client.listThings(second.config, {}, { retry: 0 })).status).toBe(503);
  });

  it("sends a request that is safe to repeat again after a 429, 502, 503 or 504, and after no response", async () => {
    const { sent, config } = answering(status(503), new TypeError("fetch failed"), status(200));
    const result = await client.listThings(config);
    expect(result).toMatchObject({ success: true, status: 200 });
    expect(sent).toHaveLength(3);

    for (const code of [429, 502, 504]) {
      const again = answering(status(code), status(200));
      expect(
        (await client.listThings({ ...again.config, retry: 1 }, {}, { retry: { attempts: 1, delay: 1 } })).status,
      ).toBe(200);
    }
    const other = answering(status(500), status(200));
    expect((await client.listThings(other.config)).status).toBe(500);
    expect(other.sent).toHaveLength(1);
  });

  it("gives up after the attempts it was allowed", async () => {
    const busy = answering(status(503), status(503), status(503), status(200));
    expect((await client.listThings(busy.config)).status).toBe(503);
    expect(busy.sent).toHaveLength(3);

    const down = answering(new TypeError("one"), new TypeError("two"), new TypeError("three"));
    await expect(client.listThings(down.config)).rejects.toThrow("three");
  });

  it("sends a POST again only when the operation takes an Idempotency-Key, with one key for every attempt", async () => {
    const plain = answering(status(503), status(201));
    expect((await client.createThing(plain.config)).status).toBe(503);
    expect(plain.sent).toHaveLength(1);

    const keyed = answering(status(503), status(503), status(201));
    expect((await client.createPayment(keyed.config)).status).toBe(201);
    const keys = keyed.sent.map((headers) => headers["idempotency-key"]);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(new Set(keys).size).toBe(1);

    const own = answering(status(503), status(201));
    await client.createPayment(own.config, { headers: { "idempotency-key": "mine" } });
    expect(own.sent.map((headers) => headers["idempotency-key"])).toEqual(["mine", "mine"]);

    const once = answering(status(201));
    await client.createPayment({ ...once.config, retry: undefined });
    expect(once.sent[0]).not.toHaveProperty("idempotency-key");
  });

  it("waits as long as Retry-After says, and returns the response when that is longer than maxDelay", async () => {
    const soon = answering(status(429, { "retry-after": "0" }), status(200));
    expect((await client.listThings({ ...soon.config, retry: { attempts: 1, delay: 60_000 } })).status).toBe(200);

    const date = answering(status(429, { "retry-after": new Date(Date.now() - 1000).toUTCString() }), status(200));
    expect((await client.listThings({ ...date.config, retry: { attempts: 1, delay: 60_000 } })).status).toBe(200);

    const late = answering(status(429, { "retry-after": "120" }), status(200));
    expect((await client.listThings(late.config)).status).toBe(429);
    expect(late.sent).toHaveLength(1);
  });

  it("stops waiting when the call is aborted", async () => {
    const { sent, config } = answering(status(503), status(200));
    const controller = new AbortController();
    const call = client.listThings(
      { ...config, retry: { attempts: 1, delay: 60_000 } },
      {},
      { signal: controller.signal },
    );
    setTimeout(() => controller.abort(new Error("stopped")), 5);
    await expect(call).rejects.toThrow("stopped");
    expect(sent).toHaveLength(1);
  });

  it("retries without validation too", async () => {
    const bare: RetryClient = await generated(retryDocument, { includeClient: true, clientValidation: "none" });
    const { sent, config } = answering(status(503), status(201));
    expect((await bare.createPayment(config)).status).toBe(201);
    expect(sent[1]!["idempotency-key"]).toBe(sent[0]!["idempotency-key"]!);
  });
});
