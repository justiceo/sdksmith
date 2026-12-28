import { convertOpenApiToZod } from "../src/index.js";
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

it("rejects unevaluated keys across allOf and refs and warns for dynamic properties", async () => {
  const spec = {
    openapi: "3.1.0",
    components: {
      schemas: {
        Base: { type: "object", properties: { a: { type: "integer" } } },
        Closed: {
          allOf: [{ $ref: "#/components/schemas/Base" }, { type: "object", properties: { b: { type: "boolean" } } }],
          unevaluatedProperties: false,
        },
        Ref: { $ref: "#/components/schemas/Base", unevaluatedProperties: false },
        Dynamic: { type: "object", patternProperties: { "^x": true }, unevaluatedProperties: false },
      },
    },
  };
  const { ClosedSchema, RefSchema } = await generated(spec);
  expect(ClosedSchema.parse({ a: 1, b: false })).toEqual({ a: 1, b: false });
  expect(ClosedSchema.safeParse({ a: 1, b: false, c: 0 }).success).toBe(false);
  expect(RefSchema.safeParse({ a: 1, c: 2 }).success).toBe(false);
  expect(
    convertOpenApiToZod(spec)
      .diagnostics.filter((d) => d.code === "unsupported.keyword")
      .map((d) => d.path),
  ).toEqual(["#/components/schemas/Dynamic/unevaluatedProperties"]);
});
it("applies untyped required only to objects, including in nullable and conditional branches", async () => {
  const properties = { id: { type: "integer" }, x: { type: "string" } };
  const { ChoiceSchema, OtherSchema, TypedSchema } = await generated(
    spec({
      Choice: { type: ["object", "null"], properties, anyOf: [{ required: ["x"] }, { required: ["id"] }] },
      Other: { if: { type: "integer" }, then: { minimum: 3 }, else: { required: ["x"] } },
      Typed: { type: "object", required: ["x"] },
    }),
    { strictObjects: true },
  );
  expect(ChoiceSchema.parse(null)).toBeNull();
  expect(ChoiceSchema.parse({ id: 1, x: "a" })).toEqual({ id: 1, x: "a" });
  expect(ChoiceSchema.safeParse({}).success).toBe(false);
  for (const input of ["text", false, null, [1], { x: true }]) {
    expect(OtherSchema.parse(input)).toEqual(input);
  }
  for (const input of [2, {}]) {
    expect(OtherSchema.safeParse(input).success).toBe(false);
  }
  expect(TypedSchema.safeParse(null).success).toBe(false);
});

it("applies defaults outside unevaluated-property checks on inline and referenced fields", async () => {
  const child = { type: "object", properties: { x: { type: "string" } }, default: {} };
  const doc = spec({
    Child: child,
    Parent: {
      type: "object",
      properties: {
        inline: { ...child, unevaluatedProperties: false },
        ref: { $ref: "#/components/schemas/Child", unevaluatedProperties: false },
      },
    },
  });
  const { ParentSchema } = await generated(doc);
  expect(ParentSchema.parse({})).toEqual({ inline: {}, ref: {} });
  for (const key of ["inline", "ref"]) {
    expect(ParentSchema.safeParse({ [key]: { other: 1 } }).success).toBe(false);
  }
  await compileGenerated(
    doc,
    {},
    'import { ParentSchema } from "./api/schema"; const p = ParentSchema.parse({}); p.inline.x; p.ref.x;',
  );
});

it("fills optional tuple slots with their declared defaults", async () => {
  const { PairSchema } = await generated(
    spec({
      Pair: {
        type: "array",
        prefixItems: [
          { type: "string", default: "x" },
          { type: "integer", default: 1 },
        ],
        items: false,
      },
    }),
  );
  expect(PairSchema.parse([])).toEqual(["x", 1]);
  expect(PairSchema.parse(["y"])).toEqual(["y", 1]);
});
