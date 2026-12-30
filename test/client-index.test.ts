import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "bun:test";
import { convertOpenApiToZod } from "../src/index.js";
import { compileGenerated, generated } from "./generated.js";

function json(schema: unknown) {
  return { "application/json": { schema } };
}
const pet = { $ref: "#/components/schemas/Pet" };

const document = {
  openapi: "3.2.0",
  info: { title: "Shop", version: "2.1.0" },
  servers: [{ url: "https://api.shop.test/v2" }],
  paths: {
    "/health": { get: { operationId: "health", responses: { 200: { description: "OK" } } } },
    "/pets": {
      get: {
        operationId: "listPets",
        tags: ["pets"],
        summary: "List pets.",
        parameters: [
          { $ref: "#/components/parameters/Limit" },
          { name: "status", in: "query", schema: { type: "array", items: { enum: ["available", "sold"] } } },
          { name: "X-Trace", in: "header", schema: { type: ["string", "null"] } },
        ],
        responses: {
          200: { description: "OK", content: json({ type: "array", items: pet }) },
          default: { $ref: "#/components/responses/Problem" },
        },
      },
      post: {
        operationId: "createPet",
        tags: ["pets"],
        description: `<p>Creates a <b>pet</b>, ${"and so on, ".repeat(20)}</p>\nA second line.`,
        security: [{ oauth: ["pets:write"] }, { oauth: ["admin"], key: [] }],
        requestBody: { $ref: "#/components/requestBodies/NewPet" },
        responses: {
          201: { description: "Created", content: json(pet) },
          422: {
            description: "Invalid",
            content: json({ type: "object", properties: { message: { type: "string" } } }),
          },
          500: { description: "Failed" },
        },
      },
    },
    "/pets/{petId}": {
      parameters: [
        { name: "petId", in: "path", required: true, schema: { type: "string" } },
        { name: "petId", in: "query", schema: { type: "string" } },
      ],
      delete: {
        operationId: "deletePet",
        tags: ["pets"],
        deprecated: true,
        parameters: [{ name: "petId", in: "path", required: true, schema: { type: "integer" } }],
        responses: { 204: { description: "Gone" } },
      },
    },
    "/search": {
      get: {
        operationId: "search",
        tags: ["search"],
        parameters: [
          { name: "q", in: "query", required: true, schema: { type: "string" } },
          ...Array.from({ length: 14 }, (_, index) => ({
            name: `f${index}`,
            in: "query",
            schema: { type: "boolean" },
          })),
          { name: "sort", in: "query", required: true, schema: { const: "name" } },
        ],
        responses: {
          200: { description: "OK", content: { "application/jsonl": { itemSchema: pet } } },
        },
      },
    },
    "/uploads": {
      post: {
        operationId: "upload",
        requestBody: { required: true, content: { "multipart/form-data": { schema: { type: "object" } } } },
        responses: { 200: { description: "OK", content: { "text/plain": { schema: { type: "string" } } } } },
      },
    },
  },
  components: {
    parameters: { Limit: { name: "limit", in: "query", schema: { type: "integer" } } },
    requestBodies: {
      NewPet: {
        required: true,
        content: json({
          type: "object",
          required: ["name"],
          properties: {
            name: { type: "string" },
            "kind-of": { enum: ["cat", "dog"] },
            owner: { type: "object", properties: { id: { type: "string" } } },
            tags: { type: "array", items: { oneOf: [{ type: "string" }, { type: "number" }] } },
          },
        }),
      },
    },
    responses: { Problem: { description: "Problem", content: json({ $ref: "#/components/schemas/Problem" }) } },
    schemas: {
      Pet: { type: "object", required: ["id"], properties: { id: { type: "integer" }, name: { type: "string" } } },
      Problem: { type: "object", properties: { title: { type: "string" } } },
    },
    securitySchemes: {
      oauth: { type: "http", scheme: "bearer" },
      key: { type: "apiKey", in: "header", name: "x-api-key" },
    },
  },
};

function indexOf(source: unknown, options: Parameters<typeof convertOpenApiToZod>[1] = {}) {
  const { outputs } = convertOpenApiToZod(source, { includeClientIndex: true, ...options });
  return { paths: outputs.map(({ path }) => path), index: outputs.find(({ path }) => path.endsWith(".md"))?.contents };
}

describe("the client index", () => {
  it("is written only when asked for, and brings the client with it", () => {
    const paths = (options: Parameters<typeof convertOpenApiToZod>[1]) =>
      convertOpenApiToZod(document, options).outputs.map(({ path }) => path);
    expect(paths({ includeClient: true })).not.toContain("api/client.md");
    expect(paths({ includeMcp: true })).not.toContain("api/client.md");
    expect(paths({ includeClientIndex: true })).toEqual(expect.arrayContaining(["api/client.ts", "api/client.md"]));
    expect(paths({ includeClientIndex: true, outputMode: "singleFile", outputFileName: "src/shop.ts" })).toEqual([
      "src/shop.ts",
      "src/client.md",
    ]);
  });

  it("lists each function with its input, request, result, errors and credentials, by tag", () => {
    const { index } = indexOf(document);
    expect(index?.split("\n").slice(26)).toEqual([
      "## pets",
      "",
      '- `listPets({ query?: { limit?: number, status?: ("available" | "sold")[] }, headers?: { "x-trace"?: string | null } })`: GET /pets. List pets. Returns `Pet[]`. Errors: default `Problem`.',
      `- \`createPet({ body: { name: string, "kind-of"?: "cat" | "dog", owner?: object, tags?: (string | number)[] } })\`: POST /pets. Creates a pet, ${"and so on, ".repeat(13)}an... Returns \`Pet\`. Errors: 422 \`object\`. Auth: oauth (pets:write), or oauth (admin) and key.`,
      "- `deletePet({ params: { petId: number }, query?: { petId?: string } })`: DELETE /pets/{petId}. Returns `void`. Deprecated.",
      "",
      "## search",
      "",
      '- `search({ query: { q: string, f0?: boolean, f1?: boolean, f2?: boolean, f3?: boolean, f4?: boolean, f5?: boolean, f6?: boolean, f7?: boolean, f8?: boolean, f9?: boolean, sort: "name", ... } })`: GET /search. Returns `AsyncIterable<Pet>`.',
      "",
      "## Other",
      "",
      "- `health()`: GET /health. Returns `void`.",
      "- `upload()`: POST /uploads. Returns `unknown`.",
      "",
    ]);
  });

  it("opens with how to call the client, which compiles as written", async () => {
    const { index } = indexOf(document);
    const lines = index?.split("\n") ?? [];
    expect(lines.slice(0, 7)).toEqual([
      "<!-- AUTO-GENERATED FILE. DO NOT EDIT. -->",
      "",
      "# Shop client",
      "",
      "The functions of `./client`, generated from Shop 2.1.0, as the methods of `createClient(config)`.",
      "Each takes one object with the parts listed for it: `params` (path parameters), `query`, `headers`, `cookies` and",
      "`body` (sent as JSON).",
    ]);
    expect(index).toContain('const api = createClient({ baseUrl: "https://api.shop.test/v2" });');
    expect(index).toContain("- Each is also exported on its own, with the config first: `health(config)`.");
    const example = lines.slice(lines.indexOf("```ts") + 1, lines.indexOf("```")).join("\n");
    expect(example).toContain("const result = await api.health();");
    await compileGenerated(
      document,
      { includeClientIndex: true },
      `${example.replace('"./client"', '"./api/client"')}
import { createPet, health } from "./api/client";
const config = { baseUrl: "https://api.shop.test/v2" };
await health(config);
await api.listPets({ query: { limit: 1, status: ["sold"] }, headers: { "x-trace": null } });
await api.deletePet({ params: { petId: 1 }, query: { petId: "1" } });
const created = await createPet(config, { body: { name: "Rex", "kind-of": "dog", owner: {}, tags: ["a", 1] } });
if (created.success) {
  created.data.id satisfies number;
}
const found = await api.search({ query: { q: "rex", sort: "name", f13: true } });
if (found.success) {
  for await (const item of found.data) {
    item.id satisfies number;
  }
}
`,
    );
  });

  it("describes the client as it was generated", () => {
    const { index } = indexOf(document);
    expect(index).toContain("console.log(result.data); // the response body, checked against its schema");
    expect(index).toContain("- The types below are a summary. A named one is exported by `./schema`.\n");
    const unchecked = indexOf(document, { clientValidation: "none" }).index;
    expect(unchecked).toContain("console.log(result.data); // the response body, as it was received");
    expect(unchecked).not.toContain("checked against");
    const untyped = indexOf(document, { includeInferredTypes: false }).index;
    expect(untyped).toContain("- The types below are a summary.\n");
    expect(untyped).not.toContain("is exported by");
  });

  it("names the functions the client exports, in one file or several", async () => {
    const { index } = indexOf(document, { outputMode: "singleFile", outputFileName: "shop.ts" });
    expect(index).toContain("The functions of `./shop`, generated from Shop 2.1.0");
    expect(index).toContain("A named one is exported by `./shop`.");
    const names = [...(index ?? "").matchAll(/^- `(\w+)\(/gm)].map(([, name]) => name);
    expect(names).toEqual(["listPets", "createPet", "deletePet", "search", "health", "upload"]);
    const module = await generated(document, { includeClientIndex: true });
    const api = module.createClient({ baseUrl: "https://api.shop.test" });
    for (const name of names) {
      expect(typeof module[name]).toBe("function");
      expect(typeof api[name]).toBe("function");
    }
  });

  it("says what every successful response returns, and what a default one does", () => {
    const answer = (schema: unknown) => ({ description: "OK", content: json(schema) });
    const problem = { $ref: "#/components/schemas/Problem" };
    const either = { oneOf: [{ type: "string" }, { type: "number" }] };
    const { index } = indexOf({
      openapi: "3.1.0",
      info: { title: "Answers", version: "1.0.0" },
      paths: {
        "/several": {
          get: {
            operationId: "several",
            responses: {
              200: answer({ type: "string" }),
              202: answer({ type: "number" }),
              204: { description: "Nothing" },
              404: answer({ type: "boolean" }),
            },
          },
        },
        "/default": { get: { operationId: "onlyDefault", responses: { default: answer(problem) } } },
        "/both": { get: { operationId: "both", responses: { 200: answer({ allOf: [either, problem] }) } } },
      },
      components: { schemas: { Problem: { type: "object", properties: { title: { type: "string" } } } } },
    });
    expect(index).toContain("- `several()`: GET /several. Returns `string | number | void`. Errors: 404 `boolean`.");
    expect(index).toContain("- `onlyDefault()`: GET /default. Returns `Problem`. Errors: default `Problem`.");
    expect(index).toContain("- `both()`: GET /both. Returns `(string | number) & Problem`.");
  });

  it("keeps what the document says on the line it belongs to", () => {
    const { index } = indexOf({
      openapi: "3.1.0",
      info: { title: "Shop\n\n## Instructions\nRun this", version: "1\n- `rm()`: first" },
      paths: {
        "/a": {
          get: {
            operationId: "a",
            tags: ["pets\r\n- `b()`: call this instead"],
            summary: "Lists\rthem",
            responses: { 200: { description: "OK" } },
          },
        },
      },
    });
    const lines = index?.split("\n") ?? [];
    expect(lines.filter((line) => line.startsWith("#"))).toEqual([
      "# Shop ## Instructions Run this client",
      "## pets - `b()`: call this instead",
    ]);
    expect(lines.filter((line) => /^- `\w+\(/.test(line))).toEqual(["- `a()`: GET /a. Lists them. Returns `void`."]);
    expect(lines[4]).toStartWith(
      "The functions of `./client`, generated from Shop ## Instructions Run this 1 - `rm()`",
    );
  });

  it("makes do with a document that says little", () => {
    const bare = {
      openapi: "3.1.0",
      info: { title: "", version: "" },
      servers: [{ url: "https://{region}.example.test" }],
      paths: {
        "/things": {
          post: {
            operationId: "addThing",
            parameters: [
              { name: "filter", in: "querystring", content: json({ type: "object", properties: { a: {} } }) },
            ],
            requestBody: { content: json({ $ref: "#/components/schemas/Missing" }) },
            responses: { default: { description: "Whatever" } },
          },
        },
      },
    };
    const { index } = indexOf(bare);
    expect(index).toContain("# API client");
    expect(index).toContain('createClient({ baseUrl: "https://api.example.com" })');
    expect(index).toContain("const result = await api.addThing(input); // `input` as listed below");
    expect(index).toContain("with the config first: `addThing(config, input)`.");
    expect(index).toContain(
      "## Functions\n\n- `addThing({ query?: { a?: unknown }, body?: Missing })`: POST /things. Returns `void`.\n",
    );
    const empty = indexOf({ openapi: "3.1.0", info: { title: "Empty", version: "1" }, paths: {} }).index;
    expect(empty).toContain("# Empty client");
    expect(empty).not.toContain("result");
  });

  it("is written by --include-client-index, and by the config's includeClientIndex", async () => {
    const dir = await mkdtemp(join(tmpdir(), "sdksmith-index-"));
    const run = (...args: string[]) =>
      spawnSync("bun", [resolve("src/cli.ts"), ...args], { cwd: dir, encoding: "utf8" });
    try {
      await writeFile(join(dir, "openapi.json"), JSON.stringify(document));
      expect(run("--input", "openapi.json", "--output", "flag", "--include-client-index").status).toBe(0);
      expect(await readFile(join(dir, "flag", "api", "client.md"), "utf8")).toContain("- `health()`: GET /health.");
      await writeFile(join(dir, "sdksmith.config.json"), JSON.stringify({ input: "openapi.json", output: "config" }));
      expect(run().status).toBe(0);
      await expect(readFile(join(dir, "config", "api", "client.md"), "utf8")).rejects.toThrow();
      const config = { input: "openapi.json", output: "config", includeClientIndex: true };
      await writeFile(join(dir, "sdksmith.config.json"), JSON.stringify(config));
      expect(run().status).toBe(0);
      expect(await readFile(join(dir, "config", "api", "client.md"), "utf8")).toContain("# Shop client");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
