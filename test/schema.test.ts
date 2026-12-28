import { expect, it } from "bun:test";
import { generated, compileGenerated } from "./generated.js";

function spec(schemas: Record<string, unknown>) {
  return { openapi: "3.1.0", paths: {}, components: { schemas } };
}

it("checks siblings of composition and combines constraints on the same property", async () => {
  const { RuleSchema, WordSchema, NumberSchema } = await generated(
    spec({
      Rule: {
        type: "object",
        required: ["id"],
        properties: { id: { type: "integer" } },
        anyOf: [{ required: ["x"] }, { required: ["y"] }],
        allOf: [
          { properties: { id: { type: "number", minimum: 2 } } },
          { properties: { id: { type: "number", maximum: 4 } } },
        ],
      },
      Word: { oneOf: [{ type: "string" }, { type: "null" }], minLength: 3, not: { const: "bad" } },
      Number: { oneOf: [{ type: "number" }, { type: "integer" }] },
    }),
  );
  expect(RuleSchema.parse({ id: 3, x: false })).toEqual({ id: 3, x: false });
  for (const value of [{ id: 3 }, { x: true }, { id: 2.5, x: true }, { id: 1, y: null }, { id: 5, x: true }]) {
    expect(RuleSchema.safeParse(value).success).toBe(false);
  }
  expect(WordSchema.parse(null)).toBeNull();
  expect(WordSchema.parse("good")).toBe("good");
  for (const value of ["no", "bad", 2]) {
    expect(WordSchema.safeParse(value).success).toBe(false);
  }
  expect(NumberSchema.safeParse(1).success).toBe(false);
  expect(NumberSchema.parse(1.1)).toBe(1.1);
});

it("checks required-only conditions, negation and boolean subschemas before stripping keys", async () => {
  const { ChoiceSchema, EmptySchema } = await generated(
    spec({
      Choice: {
        type: "object",
        properties: { flag: true, x: true, y: true, never: false },
        if: { required: ["flag"] },
        then: { required: ["x"] },
        else: { required: ["y"] },
        not: { required: ["x", "y"] },
      },
      Empty: { type: "array", items: false },
    }),
  );
  for (const input of [{ flag: false, x: 5 }, { y: null }]) {
    expect(ChoiceSchema.parse(input)).toEqual(input);
  }
  for (const input of [{ flag: null, y: 1 }, { x: 1 }, { x: 1, y: 2 }, { y: 0, never: null }]) {
    expect(ChoiceSchema.safeParse(input).success).toBe(false);
  }
  expect(EmptySchema.parse([])).toEqual([]);
  expect(EmptySchema.safeParse([null]).success).toBe(false);
});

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

it("keeps transformed fields when combining object checks, including in strict mode", async () => {
  const properties = { name: { type: "string", "x-trim": true }, alias: { type: "string" } };
  const doc = spec({
    Typed: { type: "object", anyOf: [{ type: "object", properties, required: ["name"] }] },
    Choice: { type: "object", properties, oneOf: [{ required: ["name"] }, { required: ["alias"] }] },
    Conditional: {
      type: "object",
      properties,
      if: { required: ["name"] },
      then: { required: ["alias"] },
      not: { properties: { name: { const: "banned" } }, required: ["name"] },
    },
  });
  for (const strictObjects of [true, false]) {
    const { TypedSchema, ChoiceSchema, ConditionalSchema } = await generated(doc, { strictObjects });
    for (const schema of [TypedSchema, ChoiceSchema]) {
      expect(schema.parse({ name: "  user " })).toEqual({ name: "user" });
    }
    expect(ChoiceSchema.safeParse({ name: "a", alias: "b" }).success).toBe(false);
    expect(ConditionalSchema.safeParse({ name: "a" }).success).toBe(false);
    expect(ConditionalSchema.safeParse({ name: "banned", alias: "b" }).success).toBe(false);
    expect(ConditionalSchema.parse({ name: "a", alias: "b" })).toEqual({ name: "a", alias: "b" });
  }
  await compileGenerated(doc, {}, 'import {ChoiceSchema} from "./api/schema"; ChoiceSchema.parse({name:"a"});');
});

it("compiles bounded tuples with optional prefix items and a forbidden rest", async () => {
  const doc = spec({
    Pair: {
      type: "array",
      prefixItems: [{ type: "string" }, { type: "integer" }],
      items: false,
      minItems: 1,
      maxItems: 2,
    },
  });
  const { PairSchema } = await generated(doc);
  expect(PairSchema.parse(["a"])).toEqual(["a"]);
  expect(PairSchema.parse(["a", 2])).toEqual(["a", 2]);
  for (const input of [[], ["a", null], ["a", 2, 3]]) {
    expect(PairSchema.safeParse(input).success).toBe(false);
  }
  await compileGenerated(doc, {}, 'import type {Pair} from "./api/schema";const pair:Pair=["a"];');
});
