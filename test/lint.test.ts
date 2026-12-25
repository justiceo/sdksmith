import { describe, expect, it } from "bun:test";
import { type LintRules, lintOpenApiDocument } from "../src/lint.js";

type Json = Record<string, unknown>;

const ok = { "200": { description: "OK" }, default: { description: "Error" } };

function documentWith(paths: Json, extra: Json = {}): Json {
  return { openapi: "3.1.0", info: { title: "Shop", version: "1" }, paths, ...extra };
}

// Each path is its own "file", named after the path's first segment, as a document split by area would be.
function fileOf(pointer: string): string | undefined {
  const match = /^#\/paths\/~1([a-z-]+)/.exec(pointer);
  return match ? `api/${match[1]}.yaml` : pointer.startsWith("#/components") ? "api/_shared.yaml" : undefined;
}

function lint(document: Json, rules: LintRules): string[] {
  return lintOpenApiDocument(document, rules, { fileOf }).map((issue) => `${issue.path} ${issue.message}`);
}

describe("lintOpenApiDocument", () => {
  it("reports nothing when no rule is on", () => {
    const document = documentWith({ "/pets": { get: { "x-anything": 1, responses: {} } } });

    expect(lintOpenApiDocument(document, {})).toEqual([]);
  });

  it("refuses a path item that is a $ref, whose operations it would miss", () => {
    const document = documentWith({ "/pets": { $ref: "#/components/pathItems/Pets" } });

    expect(() => lint(document, { summary: true })).toThrow("Path item $ref is not supported");
  });

  it("requires a unique operationId that is an identifier", () => {
    const document = documentWith({
      "/pets": {
        get: { operationId: "petsList", responses: ok },
        post: { operationId: "pets-create", responses: ok },
        delete: { responses: ok },
      },
      "/orders": { get: { operationId: "petsList", responses: ok } },
    });

    expect(lint(document, { operationId: "required" })).toEqual([
      '#/paths/~1orders/get/operationId "petsList" is also the operationId of GET /pets.',
      "#/paths/~1pets/delete The operation has no operationId.",
      '#/paths/~1pets/post/operationId "pets-create" is not a valid identifier.',
    ]);
  });

  it("requires an operationId to start with its file's name, at a word boundary", () => {
    const document = documentWith({
      "/pets": {
        get: { operationId: "petsList", responses: ok },
        post: { operationId: "pets", responses: ok },
        put: { operationId: "petshopOpen", responses: ok },
      },
      "/pet-owners": { get: { operationId: "petOwnersList", responses: ok } },
      "/orders": { get: { operationId: "listOrders", responses: ok } },
    });

    expect(lint(document, { operationId: { prefix: "file" } })).toEqual([
      '#/paths/~1orders/get/operationId "listOrders" must start with "orders", after its file.',
      '#/paths/~1pets/put/operationId "petshopOpen" must start with "pets", after its file.',
    ]);
  });

  it("requires an operationId to start with its first tag", () => {
    const document = documentWith({
      "/pets": {
        get: { operationId: "petCareList", tags: ["pet-care"], responses: ok },
        post: { operationId: "petsCreate", tags: ["pet-care"], responses: ok },
        put: { operationId: "petsUpdate", responses: ok },
      },
    });

    expect(lint(document, { operationId: { prefix: "tag" } })).toEqual([
      '#/paths/~1pets/post/operationId "petsCreate" must start with "petCare", after its tag.',
      "#/paths/~1pets/put/operationId The operation has no tag to take its prefix from.",
    ]);
  });

  it("requires a tag, or exactly the file's name as the one tag", () => {
    const document = documentWith({
      "/pets": {
        get: { tags: ["pets"], responses: ok },
        post: { tags: ["pets", "admin"], responses: ok },
        put: { tags: ["animals"], responses: ok },
        delete: { responses: ok },
      },
    });

    expect(lint(document, { tag: "required" })).toEqual(["#/paths/~1pets/delete The operation has no tag."]);
    expect(lint(document, { tag: "file" })).toEqual([
      '#/paths/~1pets/delete The operation\'s tags must be exactly ["pets"], after its file.',
      '#/paths/~1pets/post The operation\'s tags must be exactly ["pets"], after its file.',
      '#/paths/~1pets/put The operation\'s tags must be exactly ["pets"], after its file.',
    ]);
  });

  it("refuses the rules that go by file when it is not told the files", () => {
    expect(() => lintOpenApiDocument(documentWith({}), { tag: "file" })).toThrow("need to know which file");
  });

  it("requires a summary", () => {
    const document = documentWith({
      "/pets": { get: { summary: "List pets", responses: ok }, post: { summary: " ", responses: ok } },
    });

    expect(lint(document, { summary: true })).toEqual(["#/paths/~1pets/post The operation has no summary."]);
  });

  it("limits the security schemes used, and can require each operation to state its own", () => {
    const document = documentWith(
      {
        "/pets": {
          get: { security: [], responses: ok },
          post: { security: [{ session: ["pets.write"] }, { paystackSignature: [] }], responses: ok },
          put: { security: [{ session: [], basicAuth: [] }], responses: ok },
          delete: { responses: ok },
        },
      },
      { security: [{ legacyKey: [] }] },
    );

    expect(lint(document, { security: { allowed: ["session", "*Signature"], explicit: true } })).toEqual([
      '#/security/0/legacyKey The security scheme "legacyKey" is not one of: session, *Signature.',
      "#/paths/~1pets/delete The operation does not state its own security.",
      '#/paths/~1pets/put/security/0/basicAuth The security scheme "basicAuth" is not one of: session, *Signature.',
    ]);
  });

  it("limits and requires response statuses", () => {
    const document = documentWith({
      "/pets": {
        get: { responses: ok },
        post: { responses: { "201": { description: "Created" }, default: { description: "Error" }, "x-note": 1 } },
        put: { responses: { "200": { description: "OK" } } },
      },
    });

    expect(lint(document, { responses: { allow: ["200", "default"], require: ["200", "default"] } })).toEqual([
      '#/paths/~1pets/post/responses The operation has no "200" response.',
      '#/paths/~1pets/post/responses/201 The response "201" is not one of: 200, default.',
      '#/paths/~1pets/put/responses The operation has no "default" response.',
    ]);
  });

  it("requires a JSON request body to be an object, through $ref and allOf", () => {
    const body = (schema: Json): Json => ({ content: { "application/json": { schema } } });
    const document = documentWith(
      {
        "/pets": {
          post: { requestBody: body({ $ref: "#/components/schemas/Pet" }), responses: ok },
          put: {
            requestBody: body({ allOf: [{ $ref: "#/components/schemas/Pet" }, { type: "object" }] }),
            responses: ok,
          },
          patch: { requestBody: body({ type: "array", items: { type: "string" } }), responses: ok },
          delete: { requestBody: { content: { "text/plain": { schema: { type: "string" } } } }, responses: ok },
        },
        "/orders": { post: { requestBody: { $ref: "#/components/requestBodies/Names" }, responses: ok } },
      },
      {
        components: {
          schemas: { Pet: { type: "object", properties: { name: { type: "string" } } } },
          requestBodies: { Names: body({ type: "array", items: { type: "string" } }) },
        },
      },
    );

    expect(lint(document, { requestBody: "object" })).toEqual([
      "#/components/requestBodies/Names/content/application~1json/schema The JSON request body is not an object.",
      "#/paths/~1pets/patch/requestBody/content/application~1json/schema The JSON request body is not an object.",
    ]);
  });

  it("refuses a name shared by a body field and a path or query parameter", () => {
    const document = documentWith(
      {
        "/pets/{petId}": {
          parameters: [{ name: "petId", in: "path", required: true, schema: { type: "string" } }],
          put: {
            parameters: [{ $ref: "#/components/parameters/Name" }, { name: "petId", in: "header" }],
            requestBody: { content: { "application/json": { schema: { $ref: "#/components/schemas/Pet" } } } },
            responses: ok,
          },
          get: { parameters: [{ $ref: "#/components/parameters/Name" }], responses: ok },
        },
      },
      {
        components: {
          parameters: { Name: { name: "name", in: "query", schema: { type: "string" } } },
          schemas: {
            Pet: {
              allOf: [{ type: "object", properties: { petId: { type: "string" } } }, { properties: { name: {} } }],
            },
          },
        },
      },
    );

    expect(lint(document, { inputNames: "distinct" })).toEqual([
      '#/paths/~1pets~1{petId}/put "petId" is a path parameter and a body field.',
      '#/paths/~1pets~1{petId}/put "name" is a query parameter and a body field.',
    ]);
  });

  it("forbids schema keywords wherever a schema is written, but not properties of the same name", () => {
    const document = documentWith(
      {
        "/pets": {
          get: {
            parameters: [{ name: "q", in: "query", schema: { not: { type: "number" } } }],
            responses: { "200": { description: "OK", content: { "application/json": { schema: { anyOf: [{}] } } } } },
          },
        },
      },
      {
        components: {
          schemas: {
            Pet: {
              type: "object",
              properties: { not: { type: "string" }, tags: { type: "array", items: { allOf: [{ type: "string" }] } } },
            },
          },
        },
      },
    );

    expect(lint(document, { keywords: { forbid: ["allOf", "anyOf", "not"] } })).toEqual([
      '#/components/schemas/Pet/properties/tags/items/allOf The keyword "allOf" may not be used.',
      '#/paths/~1pets/get/parameters/0/schema/not The keyword "not" may not be used.',
      '#/paths/~1pets/get/responses/200/content/application~1json/schema/anyOf The keyword "anyOf" may not be used.',
    ]);
  });

  it("allows only the listed extensions, and tells them from names that start with x-", () => {
    const document = documentWith(
      {
        "x-internal": true,
        "/pets": {
          get: {
            "x-mcp": { enabled: true, "x-inside-an-extension": 1 },
            "x-rate": 5,
            responses: {
              "200": {
                description: "OK",
                headers: { "x-request-id": { schema: { type: "string", "x-trim": true, "x-mask": true } } },
              },
              "x-note": "later",
            },
          },
        },
      },
      {
        "x-mcp": false,
        info: { title: "Shop", version: "1", "x-logo": "logo.png" },
        components: {
          schemas: {
            Pet: {
              properties: { "x-ray": { type: "string", example: { "x-not-checked": 1 } } },
              example: { "x-data": 1 },
            },
          },
          securitySchemes: { "x-api-key": { type: "apiKey", in: "header", name: "x-api-key" } },
        },
      },
    );

    expect(lint(document, { extensions: { allow: ["x-mcp", "x-trim"] } })).toEqual([
      '#/info/x-logo The extension "x-logo" may not be used.',
      '#/paths/x-internal The extension "x-internal" may not be used.',
      '#/paths/~1pets/get/responses/200/headers/x-request-id/schema/x-mask The extension "x-mask" may not be used.',
      '#/paths/~1pets/get/responses/x-note The extension "x-note" may not be used.',
      '#/paths/~1pets/get/x-rate The extension "x-rate" may not be used.',
    ]);
  });

  it("requires every path to match a pattern", () => {
    const document = documentWith({ "/v3/pets": {}, "/pets": {}, "/.well-known/thing": {} });

    expect(lint(document, { paths: { pattern: "^/(v3|\\.well-known)/" } })).toEqual([
      "#/paths/~1pets The path does not match ^/(v3|\\.well-known)/.",
    ]);
  });

  it("runs house rules with the document, a reporter and each operation's file", () => {
    const document = documentWith({
      "/pets": { get: { responses: ok }, delete: { responses: ok } },
      "/orders": { delete: { "x-confirmed": true, responses: ok } },
    });
    const issues = lintOpenApiDocument(
      document,
      {
        custom: [
          (_document, report, context) => {
            for (const item of context.operations) {
              if (item.method === "delete" && item.operation["x-confirmed"] !== true) {
                report({
                  rule: "confirmedDelete",
                  message: `${item.file} deletes without x-confirmed.`,
                  path: item.pointer,
                });
              }
            }
          },
        ],
      },
      { fileOf },
    );

    expect(issues).toEqual([
      {
        rule: "confirmedDelete",
        message: "api/pets.yaml deletes without x-confirmed.",
        path: "#/paths/~1pets/delete",
        file: "api/pets.yaml",
      },
    ]);
  });

  it("refuses a rule it does not know", () => {
    expect(() => lintOpenApiDocument(documentWith({}), { sumary: true } as LintRules)).toThrow(
      "Unknown lint rule: sumary",
    );
  });
});
