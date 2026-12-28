import { expect, it } from "bun:test";
import { convertOpenApiToZod, diffOpenApiDocuments, lintOpenApiDocument } from "../src/index.js";
import { generated, compileGenerated } from "./generated.js";

const responses = {
  200: { description: "OK", content: { "application/json": { $ref: "#/components/mediaTypes/Answer" } } },
};
const search = { type: "object", properties: { limit: { type: "integer", minimum: 1 } }, required: ["limit"] };
const query = {
  operationId: "search",
  tags: ["child"],
  parameters: [
    {
      in: "querystring",
      name: "search",
      required: true,
      content: { "application/x-www-form-urlencoded": { schema: search } },
    },
  ],
  responses,
};
const purge = {
  operationId: "purge",
  tags: ["admin"],
  parameters: [
    { in: "querystring", name: "filter", required: true, content: { "application/json": { schema: search } } },
  ],
  responses,
};
const device = {
  deviceAuthorizationUrl: "https://auth.example/device",
  tokenUrl: "https://auth.example/token",
  scopes: { read: "Read" },
};
const doc = {
  openapi: "3.2.0",
  $self: "https://api.example/openapi.json",
  servers: [{ name: "production", url: "https://api.example" }],
  tags: [
    { name: "child", parent: "parent", kind: "nav", summary: "Child" },
    { name: "parent", parent: "root" },
    { name: "root" },
  ],
  components: {
    mediaTypes: { Answer: { schema: { $ref: "#/components/schemas/Count" } } },
    schemas: { Count: { type: "integer" } },
    securitySchemes: { Auth: { type: "oauth2", flows: { deviceAuthorization: device } } },
  },
  paths: { "/items": { query, additionalOperations: { PURGE: purge } } },
};

it("routes QUERY and additional operations through client, server and MCP, including whole form and JSON queries", async () => {
  const sdk = await generated(doc, { includeServer: true, includeMcp: true });
  const server = sdk.createServer();
  server.route.search(({ query }: { query: { limit: number } }) => query.limit);
  server.route.purge(({ query }: { query: { limit: number } }) => query.limit + 1);
  const config = {
    baseUrl: "https://api.example",
    fetch: (url: string, init: RequestInit) => server.fetch(new Request(url, init)),
  };
  const client = sdk.createClient(config);
  expect(await client.search({ query: { limit: 2 } })).toMatchObject({ success: true, data: 2 });
  expect(await client.purge({ query: { limit: 2 } })).toMatchObject({ success: true, data: 3 });
  expect((await client.search({ query: { limit: 0 } })).status).toBe(400);
  expect((await sdk.getRoute({ method: "PURGE", path: "/items?bad" })).success).toBe(false);
  expect((await sdk.getRoute({ method: "QUERY", path: "/items" })).success).toBe(false);
  const mcp = sdk.createMcpServer(config);
  expect(mcp.listTools().find((tool: { name: string }) => tool.name === "search").annotations.readOnlyHint).toBe(true);
  expect((await mcp.callTool("purge", { limit: 4 })).isError).not.toBe(true);
  expect((await mcp.callTool("search", { limit: "bad" })).isError).toBe(true);
  expect(sdk.openApiMetadata).toMatchObject({
    $self: doc.$self,
    servers: doc.servers,
    tags: doc.tags,
    securitySchemes: doc.components.securitySchemes,
  });
});

it("follows parent tags and media refs and reports additional methods with their real pointers", async () => {
  const filtered = await generated(doc, { includeTags: ["root"] });
  expect(filtered.routes.map((entry: { method: string }) => entry.method)).toEqual(["query"]);
  expect(filtered.searchOperation.responses[200].content["application/json"].safeParse("oops").success).toBe(false);
  const subset = await generated(doc, { operationIds: ["purge"] });
  expect(subset.routes).toHaveLength(1);
  expect(lintOpenApiDocument(doc, { summary: true }).map((issue) => issue.path)).toEqual([
    "#/paths/~1items/additionalOperations/PURGE",
    "#/paths/~1items/query",
  ]);
  expect(diffOpenApiDocuments(doc, { ...doc, paths: {} }).map((change) => change.path)).toEqual([
    "#/paths/~1items/additionalOperations/PURGE",
    "#/paths/~1items/query",
  ]);
  expect(
    diffOpenApiDocuments(doc, {
      ...doc,
      components: { ...doc.components, schemas: { Count: { type: "string" } } },
    }).some((change) => change.level === "breaking"),
  ).toBe(true);
  const invalid = structuredClone(doc);
  invalid.paths["/items"].query.parameters.push({ ...query.parameters[0]!, name: "second" });
  expect(convertOpenApiToZod(invalid).diagnostics.some((issue) => issue.code === "invalid.parameter")).toBe(true);
});

const variantDoc = {
  openapi: "3.2.0",
  components: {
    schemas: {
      Cat: { type: "object", required: ["meow"], properties: { kind: { type: "string" }, meow: { type: "boolean" } } },
      Other: { type: "object", properties: { kind: { type: "string" }, other: { type: "string" } } },
      Animal: {
        oneOf: [{ $ref: "#/components/schemas/Cat" }, { $ref: "#/components/schemas/Other" }],
        discriminator: { propertyName: "kind", mapping: { cat: "Cat" }, defaultMapping: "#/components/schemas/Other" },
      },
      Pet: {
        anyOf: [
          { type: "object", properties: { kind: { const: "dog" } } },
          { type: "object", properties: { kind: { const: "fish" } } },
        ],
        discriminator: { propertyName: "kind" },
      },
    },
  },
};
it("selects exactly the discriminator branch, with localized errors and a default for unknown or missing tags", async () => {
  const { AnimalSchema, PetSchema } = await generated(variantDoc);
  expect(AnimalSchema.parse({ kind: "cat", meow: true })).toEqual({ kind: "cat", meow: true });
  expect(AnimalSchema.parse({ kind: "Cat", meow: true })).toEqual({ kind: "Cat", meow: true });
  expect(AnimalSchema.parse({ kind: "bird", other: "yes" })).toEqual({ kind: "bird", other: "yes" });
  expect(AnimalSchema.parse({ other: "yes" })).toEqual({ other: "yes" });
  expect(AnimalSchema.safeParse({ kind: "cat", other: "yes" }).error.issues[0].path).toEqual(["meow"]);
  expect(PetSchema.parse({ kind: "dog" })).toEqual({ kind: "dog" });
  expect(PetSchema.safeParse({ kind: "other" }).error.issues[0].path).toEqual(["kind"]);
});

it("compiles the 3.2 client, handler inputs and discriminated unions", async () => {
  await compileGenerated(
    doc,
    { includeMcp: true, includeServer: true },
    `import {createClient} from "./api/client";
 import {createServer} from "./api/server";
 createServer().route.search(({query})=>query.limit);
 const count:number=await createClient({baseUrl:"https://api.example",throwOnError:true}).purge({query:{limit:2}});
 `,
  );
  await compileGenerated(
    variantDoc,
    {},
    `import {AnimalSchema} from "./api/schema";
 const pet=AnimalSchema.parse({});
 if ("meow" in pet) { const sound:boolean=pet.meow; }`,
  );
}, 15000);

it("uses the raw JSON query string in preference to a framework's parsed keys", async () => {
  const { getRoute } = await generated(doc);
  const path = "/items?%7B%22limit%22%3A2%7D";
  const parsed = await getRoute({ method: "PURGE", url: path, query: { '{"limit":2}': "" } });
  expect(parsed).toMatchObject({ success: true, query: { limit: 2 } });
  expect(await getRoute({ method: "PURGE", path: "/items", query: { limit: 3 } })).toMatchObject({
    success: true,
    query: { limit: 3 },
  });
  expect((await getRoute({ method: "PURGE", url: "/items?%ZZ", query: { limit: 2 } })).success).toBe(false);
});

it("keeps schema references under a property named content and leaves examples opaque", async () => {
  const input = {
    openapi: "3.2.0",
    paths: {},
    components: {
      schemas: {
        Item: { type: "string" },
        Payload: {
          type: "object",
          properties: {
            content: { type: "array", items: { $ref: "#/components/schemas/Item" } },
          },
          example: { content: { items: { $ref: "not a schema" } } },
        },
      },
    },
  };
  const { PayloadSchema, ItemSchema } = await generated(input);
  expect(PayloadSchema.shape.content.unwrap().element).toBe(ItemSchema);
  expect(PayloadSchema.safeParse({ content: [2] }).success).toBe(false);
});

it("exposes discriminated branches in MCP tool descriptions and retains validation paths", async () => {
  const input = {
    ...variantDoc,
    paths: {
      "/pet": {
        post: {
          operationId: "addPet",
          requestBody: {
            required: true,
            content: { "application/json": { schema: { $ref: "#/components/schemas/Pet" } } },
          },
          responses: { 200: { description: "ok" } },
        },
      },
    },
  };
  const sdk = await generated(input, { includeMcp: true });
  const [tool] = sdk.createMcpServer({ baseUrl: "https://api.example" }).listTools();
  expect(tool.inputSchema.required).toContain("body");
  expect(tool.inputSchema.properties.body.anyOf).toMatchObject([
    { properties: { kind: { const: "dog" } } },
    { properties: { kind: { const: "fish" } } },
  ]);
});
