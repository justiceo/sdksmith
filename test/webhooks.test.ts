import { expect, it } from "bun:test";
import { convertOpenApiToZod, diffOpenApiDocuments, lintOpenApiDocument } from "../src/index.js";
import { generated, compileGenerated } from "./generated.js";

const doc = {
  openapi: "3.1.0",
  paths: { "/entries": { $ref: "#/components/pathItems/List" } },
  webhooks: { "entry.created": { $ref: "#/components/pathItems/Notify" } },
  components: {
    schemas: { Entry: { type: "object", properties: { id: { type: "integer" } }, required: ["id"] } },
    pathItems: {
      List: { $ref: "#/components/pathItems/All" },
      All: { get: { operationId: "list", tags: ["public"], responses: { 200: { description: "ok" } } } },
      Notify: {
        post: {
          parameters: [{ in: "header", name: "X-Version", required: true, schema: { type: "integer" } }],
          requestBody: {
            required: true,
            content: { "application/json": { schema: { $ref: "#/components/schemas/Entry" } } },
          },
          responses: { 204: { description: "ok" } },
        },
      },
    },
  },
};

it("resolves path item chains for filtering, routing, lint and diff", async () => {
  const { getRoute, routes } = await generated(doc, { includeTags: ["public"] });
  expect(routes).toHaveLength(1);
  expect((await getRoute({ method: "GET", path: "/entries" })).operation.operationId).toBe("list");
  expect(lintOpenApiDocument(doc, { summary: true })[0]?.path).toBe("#/paths/~1entries/get");
  expect(diffOpenApiDocuments(doc, { ...doc, paths: {} })).toContainEqual(
    expect.objectContaining({ code: "operation.removed" }),
  );
  const cycle = structuredClone(doc);
  cycle.components.pathItems.List.$ref = "#/components/pathItems/List";
  expect(convertOpenApiToZod(cycle).diagnostics).toContainEqual(expect.objectContaining({ code: "invalid.ref" }));
  expect(() => lintOpenApiDocument(cycle, { summary: true })).toThrow("Cyclic");
});

it("parses webhook requests and keeps webhook-only schemas when filtering paths", async () => {
  const { parseWebhook, webhooks, routes } = await generated(
    doc,
    { outputMode: "multiFile", includeTags: ["other"] },
    "api/router.ts",
  );
  expect(routes).toHaveLength(0);
  expect(webhooks).toHaveLength(1);
  const request = (body: string) =>
    new Request("https://receiver.example/", {
      method: "POST",
      body,
      headers: { "x-version": "3", "content-type": "application/json" },
    });
  expect(await parseWebhook("entry.created", request('{"id":1}'))).toMatchObject({
    success: true,
    body: { id: 1 },
    headers: { "x-version": 3 },
  });
  for (const body of ['{"id":false}', "{"]) {
    expect((await parseWebhook("entry.created", request(body))).success).toBe(false);
  }
  expect((await parseWebhook("entry.created", { method: "GET" })).error.code).toBe("notFound");
  expect((await parseWebhook("entry.created", { method: "POST", body: { id: 1 } })).error.location).toBe("headers");
});

it("types webhook payloads with and without the path router", async () => {
  for (const includeRouteMap of [false, true]) {
    await compileGenerated(
      doc,
      { includeRouteMap, outputMode: "singleFile" },
      `import { parseWebhook } from "./schemas";
 const result=await parseWebhook("entry.created", {method:"POST"});
 if(result.success){
 const id:number=result.body.id;
 const version:number=result.headers["x-version"];
 // @ts-expect-error id is a number
 const no:string=result.body.id;
 }`,
    );
  }
}, 15000);
