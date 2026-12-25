import { expect, test } from "bun:test";
import { convertOpenApiToZod } from "../src/index";

test("a component named like an operation's request keeps its name in single-file output", () => {
  const body = { content: { "application/json": { schema: { $ref: "#/components/schemas/CartSyncRequest" } } } };
  const { outputs } = convertOpenApiToZod(
    {
      openapi: "3.1.0",
      info: { title: "t", version: "1" },
      paths: {
        "/cart": { post: { operationId: "cartSync", requestBody: body, responses: { 204: { description: "ok" } } } },
      },
      components: { schemas: { CartSyncRequest: { type: "object", properties: { sku: { type: "string" } } } } },
    },
    { outputMode: "singleFile", outputFileName: "api.ts" },
  );
  const declared = [...outputs[0]!.contents.matchAll(/^export type (\w+)/gm)].map((match) => match[1]);
  expect(new Set(declared).size).toBe(declared.length);
  expect(declared).toContain("CartSyncRequest");
  expect(declared).toContain("CartSyncOperationRequest");
});
