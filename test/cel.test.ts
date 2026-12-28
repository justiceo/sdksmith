import { expect, it } from "bun:test";
import { convertOpenApiToZod, diffOpenApiDocuments } from "../src/index.js";
import { generated, compileGenerated } from "./generated.js";

const integer = { type: "integer" };
const limits = {
  type: "object",
  required: ["min", "max"],
  properties: { min: { $ref: "#/components/schemas/Int" }, max: integer },
  "x-validations": [
    {
      rule: "self.min + 1 <= self.max",
      message: "Invalid range",
      messageExpression: "'max must be greater than ' + string(self.min)",
      fieldPath: ".max",
    },
  ],
};
function spec(schema: unknown) {
  return {
    openapi: "3.2.0",
    components: { schemas: { Int: integer, Limits: schema } },
    paths: {
      "/limits": {
        post: {
          operationId: "limits",
          requestBody: {
            required: true,
            content: { "application/json": { schema: { $ref: "#/components/schemas/Limits" } } },
          },
          responses: {
            200: {
              description: "ok",
              content: { "application/json": { schema: { $ref: "#/components/schemas/Limits" } } },
            },
          },
        },
      },
    },
  };
}

it("evaluates integer arithmetic, reports expression messages at a field and returns ordinary JSON", async () => {
  const { LimitsSchema } = await generated(spec(limits));
  const input = { min: 1, max: 2 };
  expect(LimitsSchema.parse(input)).toEqual(input);
  expect(input.min).toBe(1);
  const failure = LimitsSchema.safeParse({ min: 2, max: 2 });
  expect(failure.error.issues[0]).toMatchObject({ message: "max must be greater than 2", path: ["max"] });
});

it("handles nested integers, doubles, arrays, maps and recursive refs without altering output", async () => {
  const schema = {
    type: "object",
    properties: {
      child: { $ref: "#/components/schemas/Limits" },
      values: { type: "array", items: integer },
      ratio: { type: "number" },
      counts: { type: "object", additionalProperties: integer },
    },
    required: ["values", "ratio", "counts"],
    "x-validations": [
      { rule: "self.values.all(x, x + 1 > 0) && self.ratio + 0.5 == 1.5 && self.counts['key'] + 1 == 2" },
      { rule: "!has(self.child) || self.child.values[0] + 1 == 3" },
    ],
  };
  const { LimitsSchema } = await generated(spec(schema));
  const value = { values: [2, 3], ratio: 1, counts: { key: 1 } };
  expect(LimitsSchema.parse({ ...value, child: value })).toEqual({ ...value, child: value });
  expect(LimitsSchema.safeParse({ ...value, child: { ...value, values: [1] } }).success).toBe(false);
  expect(LimitsSchema.safeParse({ ...value, values: [-1] }).success).toBe(false);
});

it("fails closed on evaluation errors and falls back when a message expression throws", async () => {
  const { LimitsSchema } = await generated(
    spec({
      ...limits,
      "x-validations": [
        {
          rule: "self.absent == 1",
          message: "Missing value",
          messageExpression: "self.missing",
          fieldPath: ".nested['a.b'][0]",
        },
        { rule: "false", message: "Also invalid" },
      ],
    }),
  );
  const result = LimitsSchema.safeParse({ min: 1, max: 2 });
  expect(result.error.issues).toMatchObject([
    { path: ["nested", "a.b", 0], message: "Missing value" },
    { message: "Also invalid" },
  ]);
});

it("rejects invalid syntax at generation and skips Kubernetes-only features using parsed expressions", async () => {
  const invalid = spec({ ...integer, "x-validations": [{ rule: "self >" }, { rule: "true", messageExpression: "(" }] });
  const { diagnostics } = convertOpenApiToZod(invalid);
  expect(diagnostics.filter((item) => item.level === "error").map((issue) => issue.path)).toEqual([
    "#/components/schemas/Limits/x-validations/0/rule",
    "#/components/schemas/Limits/x-validations/1/messageExpression",
  ]);
  const skipped = spec({
    type: "string",
    "x-validations": [{ rule: "oldSelf == self" }, { rule: "self.isSorted()" }, { rule: "url(self).getHost() != ''" }],
  });
  const result = convertOpenApiToZod(skipped);
  expect(result.diagnostics.filter((issue) => issue.code === "unsupported.validation")).toHaveLength(3);
  expect(result.outputs.some((output) => output.contents.includes("cel-js"))).toBe(false);
  const literal = spec({ type: "string", "x-validations": [{ rule: "self == 'oldSelf.isSorted()'" }] });
  const { LimitsSchema } = await generated(literal);
  expect(LimitsSchema.parse("oldSelf.isSorted()")).toBe("oldSelf.isSorted()");
  expect(LimitsSchema.safeParse("other").success).toBe(false);
});

it("loads CEL only for rules, validates inline operation schemas and leaves validation-free clients independent", async () => {
  expect(convertOpenApiToZod(spec(integer)).outputs.some((output) => output.contents.includes("cel-js"))).toBe(false);
  const doc = spec(limits);
  const config = { baseUrl: "https://example.com", fetch: () => Response.json({ min: 1, max: 0 }) };
  for (const clientValidation of ["none", "full"] as const) {
    const { createClient } = await generated(
      doc,
      { outputMode: "multiFile", includeClient: true, clientValidation },
      "api/client.ts",
    );
    const result = await createClient(config).limits({ body: { min: 1, max: 2 } });
    expect(result.success).toBe(clientValidation === "none");
  }
  const inline = {
    ...doc,
    paths: {
      "/test": {
        post: {
          operationId: "check",
          requestBody: { required: true, content: { "application/json": { schema: limits } } },
          responses: { 204: { description: "ok" } },
        },
      },
    },
  };
  const { checkOperation } = await generated(inline, { outputMode: "multiFile" }, "api/operations.ts");
  expect(checkOperation.request.body.safeParse({ min: 2, max: 2 }).success).toBe(false);
  await compileGenerated(
    inline,
    { includeServer: true, includeMcp: true },
    `import {checkOperation} from "./api/operations";
 const min:number=checkOperation.request.body.parse({}).min;`,
  );
  await compileGenerated(
    doc,
    { outputMode: "singleFile", includeServer: true },
    `import {LimitsSchema} from "./schemas";
 const max:number=LimitsSchema.parse({}).max;`,
  );
}, 15000);

it("diffs changes to CEL rules as constraints and message-only edits as documentation", () => {
  const after = spec(limits);
  const before = spec({ ...limits, "x-validations": [] });
  expect(diffOpenApiDocuments(before, after)).toContainEqual(
    expect.objectContaining({
      level: "breaking",
      code: "request.constraint.tightened",
      path: "#/components/schemas/Limits/x-validations",
    }),
  );
  expect(diffOpenApiDocuments(after, before)).toContainEqual(
    expect.objectContaining({ level: "compatible", code: "request.constraint.loosened" }),
  );
  const message = spec({ ...limits, "x-validations": [{ ...limits["x-validations"][0], message: "New message" }] });
  expect(diffOpenApiDocuments(after, message).map((change) => change.code)).toEqual(["documentation.changed"]);
});

it("converts tuple integers while preserving string functions and double arithmetic", async () => {
  const tuple = {
    type: "array",
    prefixItems: [integer, { type: "number" }, { type: "string" }],
    items: false,
    "x-validations": [{ rule: "self[0] + 1 == 2 && self[1] + 0.5 == 1.5 && self[2].indexOf('x') == 0" }],
  };
  const { LimitsSchema } = await generated(spec(tuple));
  expect(LimitsSchema.parse([1, 1, "x"])).toEqual([1, 1, "x"]);
  expect(LimitsSchema.safeParse([1, 1, "y"]).success).toBe(false);
});

it("types pattern, conditional and dependent integer fields without converting inactive branches", async () => {
  const typed = { properties: { n: integer } };
  const condition = { required: ["enabled"] };
  const cases = [
    { patternProperties: { "^n$": integer } },
    { if: condition, then: typed },
    { if: { not: condition }, else: typed },
    { dependentSchemas: { enabled: typed } },
  ];
  for (const shape of cases) {
    const input = spec({
      type: "object",
      additionalProperties: true,
      ...shape,
      "x-validations": [{ rule: "has(self.enabled) ? self.n + 1 == 2 : self.n + 1.0 == 2.0" }],
    });
    const { LimitsSchema } = await generated(input);
    expect(LimitsSchema.parse({ n: 1, enabled: true })).toEqual({ n: 1, enabled: true });
    expect(LimitsSchema.safeParse({ n: 5, enabled: true }).success).toBe(false);
    if (!("patternProperties" in shape)) {
      expect(LimitsSchema.parse({ n: 1 })).toEqual({ n: 1 });
    }
  }
});
