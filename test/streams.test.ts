import { expect, it } from "bun:test";
import { convertOpenApiToZod } from "../src/index.js";
import { generated, compileGenerated } from "./generated.js";

const item = { type: "object", properties: { id: { type: "integer" } }, required: ["id"] };
const event = {
  type: "object",
  properties: {
    id: { type: "string" },
    event: { type: "string" },
    data: { type: "string", contentMediaType: "application/json", contentSchema: item },
    retry: { type: "integer" },
  },
  required: ["data"],
};
function operation(operationId: string, type: string, itemSchema: unknown = item) {
  return { get: { operationId, responses: { 200: { description: "stream", content: { [type]: { itemSchema } } } } } };
}
const doc = {
  openapi: "3.2.0",
  paths: {
    "/events": operation("events", "text/event-stream", event),
    "/lines": operation("lines", "application/jsonl"),
    "/json": operation("ndjson", "application/x-ndjson"),
    "/seq": operation("seq", "application/json-seq"),
    "/plain": operation("plain", "text/event-stream", { type: "object", properties: { data: { type: "string" } } }),
  },
};
async function collect(items: AsyncIterable<unknown>) {
  const result = [];
  for await (const item of items) {
    result.push(item);
  }
  return result;
}

it("round-trips server generators, JSON inside events and plain multiline data", async () => {
  const sdk = await generated(doc, { includeServer: true, includeClient: true });
  const server = sdk.createServer({ validateResponses: true });
  const client = sdk.createClient({
    baseUrl: "https://api.example",
    throwOnError: true,
    fetch: (url: string, init: RequestInit) => server.fetch(new Request(url, init)),
  });
  for (const name of ["lines", "ndjson", "seq", "events", "plain"]) {
    const values =
      name === "events"
        ? [{ id: "1", event: "thing", data: { id: 1 }, retry: 20 }]
        : name === "plain"
          ? [{ data: "hello\nworld!" }]
          : [{ id: 1 }, { id: 2 }];
    server.route[name](async function* () {
      yield* values;
    });
    expect(await collect(await client[name]())).toEqual(values);
  }
});

function chunks(type: string, text: string) {
  const bytes = new TextEncoder().encode(text);
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const byte of bytes) {
          controller.enqueue(Uint8Array.of(byte));
        }
        controller.close();
      },
    }),
    { headers: { "content-type": `${type}; charset=utf-8` } },
  );
}

it("parses split UTF-8, CRLF, comments, multiline SSE and pretty printed sequences", async () => {
  const { createClient } = await generated(doc, { includeClient: true });
  const client = (type: string, text: string) =>
    createClient({ baseUrl: "https://api.example", throwOnError: true, fetch: () => chunks(type, text) });
  expect(
    await collect(await client("text/event-stream", ": comment\r\ndata: café\r\ndata: 🎉\r\n\r\n").plain()),
  ).toEqual([{ data: "café\n🎉" }]);
  expect(
    await collect(await client("text/event-stream", 'retry: 30\nevent: msg\ndata: {\ndata: "id": 1}\n\n').events()),
  ).toEqual([{ data: { id: 1 }, retry: 30, event: "msg" }]);
  expect(await collect(await client("application/json-seq", '\x1e{\n"id":1\n}\n\x1e{"id":2}\n').seq())).toEqual([
    { id: 1 },
    { id: 2 },
  ]);
  expect(await collect(await client("application/jsonl", '{"id":1}\n{"id":2}').lines())).toEqual([
    { id: 1 },
    { id: 2 },
  ]);
  await expect(client("text/plain", "oops").lines()).rejects.toThrow();
  await expect(collect(await client("application/json-seq", "\x1e{bad}\n").seq())).rejects.toThrow();
  await expect(collect(await client("text/event-stream", 'data: {"id":"bad"}\n\n').events())).rejects.toThrow();
});

it("validates lazily, releases on failure, and cancels the producer on early return", async () => {
  const sdk = await generated(doc, { includeClient: true, includeServer: true });
  for (const validateResponses of [false, true]) {
    let closed = false;
    const server = sdk.createServer({ validateResponses });
    server.route.lines(async function* () {
      try {
        yield { id: 1 };
        yield { id: "bad" };
      } finally {
        closed = true;
      }
    });
    const client = sdk.createClient({
      baseUrl: "https://api.example",
      fetch: (url: string, init: RequestInit) => server.fetch(new Request(url, init)),
    });
    const result = await client.lines();
    expect(result.success).toBe(true);
    const iterator = result.data[Symbol.asyncIterator]();
    expect((await iterator.next()).value).toEqual({ id: 1 });
    await expect(iterator.next()).rejects.toThrow();
    expect(closed).toBe(true);
    closed = false;
    const more = await client.lines();
    for await (const entry of more.data) {
      expect(entry.id).toBe(1);
      break;
    }
    expect(closed).toBe(true);
  }
});

it("retains framing in a validation-free client and omits stream-only MCP tools", async () => {
  const sdk = await generated(doc, { includeMcp: true, clientValidation: "none" });
  const client = sdk.createClient({
    baseUrl: "https://example.com",
    throwOnError: true,
    fetch: () => chunks("text/event-stream", 'data: {"id":"raw"}\n\n'),
  });
  expect(await collect(await client.events())).toEqual([{ data: { id: "raw" } }]);
  expect(sdk.createMcpServer({ baseUrl: "https://api.example" }).listTools()).toEqual([]);
  expect(
    convertOpenApiToZod(doc, { includeMcp: true }).diagnostics.filter(
      (issue) => issue.code === "unsupported.mcpStream",
    ),
  ).toHaveLength(5);
});

it("types streamed handler yields and client values including event data", async () => {
  for (const clientValidation of ["none", "full"] as const) {
    await compileGenerated(
      doc,
      { includeMcp: true, includeServer: true, clientValidation },
      `import { createClient } from "./api/client";
 import { createServer } from "./api/server";
 const server=createServer();
 server.route.events(async function*(){ yield {data:{id:1}}; });
 // @ts-expect-error invalid item
 server.route.lines(async function*(){ yield {id:"bad"}; });
 const client=createClient({baseUrl:"https://api.example",throwOnError:true});
 for await (const event of await client.events()){
 const id:number=event.data.id;
 // @ts-expect-error data is decoded
 const data:string=event.data;
 }
 `,
    );
  }
}, 15000);

it("keeps the JSON alternative and resolves reusable streaming responses", async () => {
  const input = {
    openapi: "3.2.0",
    components: {
      responses: {
        Feed: {
          description: "mixed",
          content: { "application/jsonl": { itemSchema: item }, "application/json": { schema: item } },
        },
      },
    },
    paths: { "/mixed": { get: { operationId: "mixed", responses: { 200: { $ref: "#/components/responses/Feed" } } } } },
  };
  const sdk = await generated(input, { includeMcp: true, includeServer: true });
  expect(sdk.createMcpServer({ baseUrl: "https://api.example" }).listTools()).toHaveLength(1);
  for (const stream of [true, false]) {
    const server = sdk.createServer({ validateResponses: true });
    async function* feed() {
      yield { id: 3 };
    }
    server.route.mixed(() => (stream ? feed() : { id: 2 }));
    const client = sdk.createClient({
      baseUrl: "https://api.example",
      throwOnError: true,
      fetch: (url: string, init: RequestInit) => server.fetch(new Request(url, init)),
    });
    const result = await client.mixed();
    if (stream) {
      expect(await collect(result)).toEqual([{ id: 3 }]);
    } else {
      expect(result).toEqual({ id: 2 });
    }
  }
});

it("chooses JSON decoding by SSE event name and ignores default errors when selecting MCP tools", async () => {
  const feed = operation("feed", "text/event-stream", {
    $ref: "#/components/schemas/Event",
    required: ["event"],
    oneOf: [
      { properties: { event: { const: "note" } } },
      { properties: { event: { const: "add" }, data: { contentMediaType: "application/json", contentSchema: item } } },
    ],
  });
  const input = {
    openapi: "3.2.0",
    components: {
      schemas: {
        Event: {
          type: "object",
          required: ["data"],
          properties: { event: { type: "string" }, data: { type: "string" } },
        },
      },
    },
    paths: {
      "/feed": {
        get: {
          ...feed.get,
          responses: {
            ...feed.get.responses,
            default: { description: "Failure", content: { "application/json": { schema: { type: "string" } } } },
          },
        },
      },
    },
  };
  const sdk = await generated(input, { includeServer: true, includeMcp: true });
  expect(sdk.createMcpServer({ baseUrl: "https://api.example" }).listTools()).toHaveLength(0);
  const server = sdk.createServer({ validateResponses: true });
  const values = [
    { event: "note", data: "{plain text}" },
    { event: "add", data: { id: 3 } },
  ];
  server.route.feed(async function* () {
    yield* values;
  });
  const client = sdk.createClient({
    baseUrl: "https://api.example",
    throwOnError: true,
    fetch: (url: string, init: RequestInit) => server.fetch(new Request(url, init)),
  });
  expect(await collect(await client.feed())).toEqual(values);
  await compileGenerated(
    input,
    { includeClient: true, includeServer: true },
    `import {createClient} from "./api/client";
 const client=createClient({baseUrl:"https://api.example",throwOnError:true});
 for await (const entry of await client.feed()) {
   if (entry.event === "add") { const id: number = entry.data.id; }
   else { const note: string = entry.data; }
 }`,
  );
});
