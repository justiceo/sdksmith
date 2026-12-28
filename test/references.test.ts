import { expect, it } from "bun:test";
import { generated } from "./generated.js";

function spec(schemas: Record<string, unknown>) {
  return { openapi: "3.1.0", paths: {}, components: { schemas } };
}

it("hoists recursive anchors and escaped deep pointers before filtering without editing the input", async () => {
  const doc = {
    ...spec({
      Tree: {
        $defs: {
          node: {
            $anchor: "branch",
            type: "object",
            required: ["id"],
            properties: { id: { $ref: "#/components/schemas/Ids/properties/a~1b~0" }, child: { $ref: "#branch" } },
          },
        },
        $ref: "#/components/schemas/Tree/$defs/node",
        "x-tags": ["tree"],
      },
      Ids: { type: "object", properties: { "a/b~": { type: "integer" } } },
    }),
    paths: {
      "/tree": {
        get: {
          operationId: "getTree",
          responses: {
            200: {
              description: "Tree",
              content: { "application/json": { schema: { $ref: "#/components/schemas/Tree" } } },
            },
          },
        },
      },
    },
  };
  const before = structuredClone(doc);
  const { TreeSchema } = await generated(doc, { operationIds: ["getTree"] });
  expect(TreeSchema.parse({ id: 1, child: { id: 2 } })).toEqual({ id: 1, child: { id: 2 } });
  expect(TreeSchema.safeParse({ id: 1, child: { id: "2" } }).success).toBe(false);
  expect(doc).toEqual(before);
});

it("hoists a deep schema pointer from a response header named x-rate", async () => {
  const input = {
    ...spec({ Counter: { type: "object", properties: { rate: { type: "integer" } } } }),
    paths: {
      "/rate": {
        get: {
          operationId: "getRate",
          responses: {
            200: {
              description: "ok",
              headers: {
                "x-rate": { schema: { $ref: "#/components/schemas/Counter/properties/rate" } },
              },
            },
          },
        },
      },
    },
  };
  const { getRateOperation } = await generated(input);
  const headers = getRateOperation.responses[200].headers;
  expect(headers.parse({ "x-rate": 3 })).toEqual({ "x-rate": 3 });
  expect(headers.safeParse({ "x-rate": "bad" }).success).toBe(false);
});
