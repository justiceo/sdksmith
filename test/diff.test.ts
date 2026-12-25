import { describe, expect, it } from "bun:test";
import { diffOpenApiDocuments } from "../src/diff.js";

// biome-ignore lint/suspicious/noExplicitAny: the tests reach into documents they build themselves.
type Doc = any;

function base(): Doc {
  return {
    openapi: "3.1.0",
    info: { title: "Shop", version: "1" },
    security: [{ session: [] }],
    paths: {
      "/pets": {
        get: {
          operationId: "petsList",
          summary: "List pets",
          parameters: [
            { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100 } },
            { name: "status", in: "query", schema: { type: "string", enum: ["available", "sold"] } },
          ],
          responses: {
            "200": {
              description: "OK",
              headers: { "X-Total": { schema: { type: "integer" } } },
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["pets"],
                    properties: { pets: { type: "array", items: { $ref: "#/components/schemas/Pet" } } },
                  },
                },
              },
            },
            default: { $ref: "#/components/responses/Error" },
          },
        },
        post: {
          operationId: "petsCreate",
          security: [{ session: ["pets.write"] }, { apiToken: ["pets.write"] }],
          requestBody: {
            required: true,
            content: { "application/json": { schema: { $ref: "#/components/schemas/NewPet" } } },
          },
          responses: {
            "200": {
              description: "OK",
              content: { "application/json": { schema: { $ref: "#/components/schemas/Pet" } } },
            },
            default: { $ref: "#/components/responses/Error" },
          },
        },
      },
      "/pets/{petId}": {
        parameters: [{ name: "petId", in: "path", required: true, schema: { type: "string" } }],
        get: {
          operationId: "petsGet",
          security: [],
          responses: {
            "200": {
              description: "OK",
              content: { "application/json": { schema: { $ref: "#/components/schemas/Pet" } } },
            },
          },
        },
      },
    },
    components: {
      securitySchemes: {
        session: { type: "apiKey", in: "cookie", name: "sid" },
        apiToken: { type: "http", scheme: "bearer" },
      },
      responses: {
        Error: {
          description: "Error",
          content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
        },
      },
      schemas: {
        Error: { type: "object", required: ["code"], properties: { code: { type: "string" } } },
        NewPet: {
          type: "object",
          required: ["name"],
          properties: {
            name: { type: "string", minLength: 1, maxLength: 60 },
            kind: { type: "string", enum: ["cat", "dog"] },
            nickname: { type: ["string", "null"] },
            owner: { $ref: "#/components/schemas/Owner" },
          },
        },
        Pet: {
          type: "object",
          required: ["id", "name", "kind"],
          properties: {
            id: { type: "string", readOnly: true },
            name: { type: "string" },
            kind: { type: "string", enum: ["cat", "dog"] },
            bornAt: { type: "string", format: "date-time" },
            owner: { $ref: "#/components/schemas/Owner" },
            friends: { type: "array", items: { $ref: "#/components/schemas/Pet" } },
            home: {
              oneOf: [{ $ref: "#/components/schemas/House" }, { $ref: "#/components/schemas/Shelter" }],
              discriminator: { propertyName: "type" },
            },
          },
        },
        Owner: {
          type: "object",
          required: ["email"],
          properties: { email: { type: "string" }, phone: { type: "string" } },
        },
        House: {
          type: "object",
          required: ["type"],
          properties: { type: { const: "house" }, street: { type: "string" } },
        },
        Shelter: {
          type: "object",
          required: ["type"],
          properties: { type: { const: "shelter" }, name: { type: "string" } },
        },
      },
    },
  };
}

/** The changes a mutation of the base document makes, as "level code path". */
function changes(mutate: (document: Doc) => void, level?: "breaking" | "compatible"): string[] {
  const after = base();
  mutate(after);
  return diffOpenApiDocuments(base(), after)
    .filter((change) => level === undefined || change.level === level)
    .map((change) => `${change.level} ${change.code} ${change.path}`);
}

const pets = "#/paths/~1pets";
const schemas = "#/components/schemas";

describe("diffOpenApiDocuments", () => {
  it("finds no change between a document and itself", () => {
    expect(changes(() => undefined)).toEqual([]);
  });

  it("does not count renaming, inlining or reordering as a change", () => {
    const found = changes((doc) => {
      const text = JSON.stringify(doc).replaceAll("#/components/schemas/Owner", "#/components/schemas/Person");
      const renamed = JSON.parse(text);
      renamed.components.schemas.Person = renamed.components.schemas.Owner;
      delete renamed.components.schemas.Owner;
      // Inline what was a reference, and write the same things in another order.
      renamed.paths["/pets"].post.requestBody.content["application/json"].schema = renamed.components.schemas.NewPet;
      renamed.paths["/pets"].get.parameters.reverse();
      renamed.components.schemas.Pet.required.reverse();
      renamed.components.schemas.Pet.kind = undefined;
      Object.assign(doc, renamed);
    });

    expect(found).toEqual([]);
  });

  it("reports removed and added operations, and a changed operationId", () => {
    const found = changes((doc) => {
      delete doc.paths["/pets"].post;
      doc.paths["/pets"].get.operationId = "listPets";
      doc.paths["/pets/{petId}"].delete = { operationId: "petsDelete", responses: {} };
    });

    expect(found).toEqual([
      `breaking operation.id.changed ${pets}/get/operationId`,
      `breaking operation.removed ${pets}/post`,
      `compatible operation.added ${pets}~1{petId}/delete`,
    ]);
  });

  it("matches an operation whose path parameter was renamed, and reports the parameter", () => {
    const found = changes((doc) => {
      doc.paths["/pets/{id}"] = doc.paths["/pets/{petId}"];
      delete doc.paths["/pets/{petId}"];
      doc.paths["/pets/{id}"].parameters[0].name = "id";
    });

    expect(found).toEqual([
      `breaking request.parameter.removed ${pets}~1{id}/get/parameters`,
      `breaking request.parameter.added.required ${pets}~1{id}/parameters/0`,
    ]);
  });

  it("reports request parameters removed, added, made required and serialized differently", () => {
    const found = changes((doc) => {
      const { parameters } = doc.paths["/pets"].get;
      parameters[0].required = true;
      parameters[1] = {
        name: "tags",
        in: "query",
        schema: { type: "array", items: { type: "string" } },
        explode: false,
      };
      parameters.push({ name: "cursor", in: "query", schema: { type: "string" } });
      parameters.push({ name: "X-Tenant", in: "header", required: true, schema: { type: "string" } });
    });
    const explodedBefore = changes((doc) => {
      const { parameters } = doc.paths["/pets"].get;
      parameters[1].explode = false;
    });

    expect(found).toEqual([
      `breaking request.parameter.removed ${pets}/get/parameters`,
      `breaking request.parameter.required ${pets}/get/parameters/0`,
      `breaking request.parameter.added.required ${pets}/get/parameters/3`,
      `compatible request.parameter.added ${pets}/get/parameters/1`,
      `compatible request.parameter.added ${pets}/get/parameters/2`,
    ]);
    expect(explodedBefore).toEqual([`breaking request.parameter.serialization.changed ${pets}/get/parameters/1`]);
  });

  it("reports request fields added as required, made required and removed, once per shared schema", () => {
    const found = changes((doc) => {
      const { NewPet } = doc.components.schemas;
      NewPet.required.push("kind", "weight");
      NewPet.properties.weight = { type: "number" };
      NewPet.properties.color = { type: "string" };
      delete NewPet.properties.nickname;
    });

    expect(found).toEqual([
      `breaking request.property.required ${schemas}/NewPet/properties/kind`,
      `breaking request.property.removed ${schemas}/NewPet/properties/nickname`,
      `breaking request.property.added.required ${schemas}/NewPet/properties/weight`,
      `compatible request.property.added ${schemas}/NewPet/properties/color`,
    ]);
  });

  it("reports a request type changed, an enum narrowed and constraints tightened", () => {
    const found = changes((doc) => {
      const { properties } = doc.components.schemas.NewPet;
      properties.name = { type: "string", minLength: 2, maxLength: 40, pattern: "^[a-z]+$", format: "hostname" };
      properties.kind.enum = ["cat"];
      properties.nickname = { type: "string" };
      doc.paths["/pets"].get.parameters[0].schema = { type: "string" };
    });

    expect(found).toEqual([
      `breaking request.enum.narrowed ${schemas}/NewPet/properties/kind`,
      `breaking request.constraint.tightened ${schemas}/NewPet/properties/name/format`,
      `breaking request.constraint.tightened ${schemas}/NewPet/properties/name/maxLength`,
      `breaking request.constraint.tightened ${schemas}/NewPet/properties/name/minLength`,
      `breaking request.constraint.tightened ${schemas}/NewPet/properties/name/pattern`,
      `breaking request.nullable.removed ${schemas}/NewPet/properties/nickname`,
      `breaking request.type.changed ${pets}/get/parameters/0/schema`,
    ]);
  });

  it("reports a type that no longer fits an enum that named none", () => {
    const schema = (value: object) => {
      const document = base();
      document.paths["/pets"].get.parameters[0].schema = value;
      return document;
    };
    const codes = (before: object, after: object) =>
      diffOpenApiDocuments(schema(before), schema(after)).map((change) => `${change.level} ${change.code}`);

    expect(codes({ enum: [1, 2] }, { type: "string" })).toEqual(["breaking request.type.changed"]);
    expect(codes({ enum: [1, 2] }, { type: "integer" })).toEqual(["compatible request.enum.widened"]);
  });

  it("counts a request that accepts more as compatible", () => {
    const found = changes((doc) => {
      const { properties } = doc.components.schemas.NewPet;
      properties.name = { type: ["string", "null"], maxLength: 80 };
      properties.kind.enum.push("bird");
      doc.components.schemas.NewPet.required = [];
      doc.paths["/pets"].get.parameters[0].schema = { type: "number", minimum: 0 };
      doc.paths["/pets"].post.requestBody.required = false;
      doc.paths["/pets"].post.requestBody.content["application/x-www-form-urlencoded"] = { schema: { type: "object" } };
    });

    expect(found.filter((change) => change.startsWith("breaking"))).toEqual([]);
    expect(found.map((change) => change.split(" ")[1])).toEqual([
      "request.enum.widened",
      "request.nullable.added",
      "request.property.optional",
      "request.constraint.loosened",
      "request.constraint.loosened",
      "request.type.widened",
      "request.constraint.loosened",
      "request.constraint.loosened",
      "request.body.optional",
      "request.mediaType.added",
    ]);
  });

  it("reports a request body made required, removed or losing a media type", () => {
    const optional = (doc: Doc): void => {
      doc.paths["/pets"].post.requestBody.required = false;
    };
    const before = base();
    optional(before);
    const madeRequired = diffOpenApiDocuments(before, base()).map((change) => change.code);
    const removed = changes((doc) => {
      delete doc.paths["/pets"].post.requestBody;
    });
    const added = changes((doc) => {
      doc.paths["/pets"].get.requestBody = { required: true, content: { "application/json": { schema: {} } } };
    });
    const otherType = changes((doc) => {
      const body = doc.paths["/pets"].post.requestBody;
      body.content = { "text/plain": { schema: { type: "string" } } };
    });

    expect(madeRequired).toEqual(["request.body.required"]);
    expect(removed).toEqual([`breaking request.body.removed ${pets}/post`]);
    expect(added).toEqual([`breaking request.body.added.required ${pets}/get/requestBody`]);
    expect(otherType).toEqual([
      `breaking request.mediaType.removed ${pets}/post/requestBody/content`,
      `compatible request.mediaType.added ${pets}/post/requestBody/content/text~1plain`,
    ]);
  });

  it("reports response statuses, media types and headers removed", () => {
    const found = changes((doc) => {
      const { responses } = doc.paths["/pets"].get;
      delete responses.default;
      responses["200"].content = { "text/csv": { schema: { type: "string" } } };
      responses["200"].headers = { "X-Page": { schema: { type: "integer" } } };
      responses["404"] = { description: "None" };
    });

    expect(found).toEqual([
      `breaking response.status.removed ${pets}/get/responses`,
      `breaking response.mediaType.removed ${pets}/get/responses/200/content`,
      `breaking response.header.removed ${pets}/get/responses/200/headers`,
      `compatible response.mediaType.added ${pets}/get/responses/200/content/text~1csv`,
      `compatible response.header.added ${pets}/get/responses/200/headers/X-Page`,
      `compatible response.status.added ${pets}/get/responses/404`,
    ]);
  });

  it("reports response fields removed, made optional or nullable, retyped, and enums widened", () => {
    const found = changes((doc) => {
      const { Pet, Owner } = doc.components.schemas;
      delete Pet.properties.bornAt;
      Pet.required = ["id", "kind"];
      Pet.properties.kind.enum.push("bird");
      Pet.properties.id = { type: "integer", readOnly: true };
      Owner.properties.email = { type: ["string", "null"] };
      Owner.properties.phone = { oneOf: [{ type: "string" }, { type: "null" }] };
    }, "breaking");

    expect(found).toEqual([
      // Owner is part of a request as well, where a field that takes null too is no problem.
      `breaking response.nullable.added ${schemas}/Owner/properties/email`,
      `breaking response.nullable.added ${schemas}/Owner/properties/phone`,
      `breaking response.property.removed ${schemas}/Pet/properties/bornAt`,
      `breaking response.type.changed ${schemas}/Pet/properties/id`,
      `breaking response.enum.widened ${schemas}/Pet/properties/kind`,
      `breaking response.property.optional ${schemas}/Pet/properties/name`,
    ]);
  });

  it("counts a response that promises more as compatible, except a format it stops promising", () => {
    const found = changes((doc) => {
      const { Pet, Error: ErrorSchema } = doc.components.schemas;
      Pet.properties.weight = { type: "number" };
      Pet.required.push("owner");
      Pet.properties.kind.enum = ["cat"];
      Pet.properties.name.maxLength = 60;
      Pet.properties.bornAt = { type: "string" };
      ErrorSchema.properties.code.format = "uuid";
    });

    expect(found).toEqual([
      `breaking response.format.changed ${schemas}/Pet/properties/bornAt/format`,
      `compatible response.constraint.tightened ${schemas}/Error/properties/code/format`,
      `compatible response.enum.narrowed ${schemas}/Pet/properties/kind`,
      `compatible response.constraint.tightened ${schemas}/Pet/properties/name/maxLength`,
      `compatible response.property.required ${schemas}/Pet/properties/owner`,
      `compatible response.property.added ${schemas}/Pet/properties/weight`,
    ]);
  });

  it("leaves a read-only field out of the request and a write-only one out of the response", () => {
    const found = changes((doc) => {
      const { Owner } = doc.components.schemas;
      Owner.properties.createdAt = { type: "string", readOnly: true };
      Owner.properties.password = { type: "string", writeOnly: true };
      Owner.required.push("createdAt", "password");
    });

    expect(found).toEqual([
      `breaking request.property.added.required ${schemas}/Owner/properties/password`,
      `compatible response.property.added ${schemas}/Owner/properties/createdAt`,
    ]);
  });

  it("folds allOf into one object before comparing", () => {
    const found = changes((doc) => {
      const { schemas: all } = doc.components;
      all.Named = {
        type: "object",
        required: ["name"],
        properties: { name: { type: "string", minLength: 1, maxLength: 60 } },
      };
      all.NewPet = {
        allOf: [
          { $ref: "#/components/schemas/Named" },
          {
            type: "object",
            required: ["kind"],
            properties: {
              kind: { type: "string", enum: ["cat", "dog"] },
              nickname: { type: ["string", "null"] },
              owner: { $ref: "#/components/schemas/Owner" },
            },
          },
        ],
      };
    });

    expect(found).toEqual([`breaking request.property.required ${schemas}/NewPet/properties/kind`]);
  });

  it("reads the spellings of nullable as one thing", () => {
    const found = changes((doc) => {
      const { properties } = doc.components.schemas.NewPet;
      properties.nickname = { type: "string", nullable: true };
      properties.owner = { anyOf: [{ $ref: "#/components/schemas/Owner" }, { type: "null" }] };
      doc.components.schemas.Pet.properties.owner = { allOf: [{ $ref: "#/components/schemas/Owner" }], nullable: true };
    });

    expect(found).toEqual([
      `breaking response.nullable.added ${schemas}/Pet/properties/owner`,
      `compatible request.nullable.added ${schemas}/NewPet/properties/owner`,
    ]);
  });

  it("pairs oneOf variants by discriminator value, so a renamed variant is compared and not replaced", () => {
    const renamed = changes((doc) => {
      const { schemas: all } = doc.components;
      all.Home = all.House;
      delete all.House;
      all.Home.properties.street = { type: "integer" };
      all.Pet.properties.home.oneOf[0] = { $ref: "#/components/schemas/Home" };
    });
    const swapped = changes((doc) => {
      const { schemas: all } = doc.components;
      all.Kennel = { type: "object", required: ["type"], properties: { type: { const: "kennel" } } };
      all.Pet.properties.home.oneOf = [{ $ref: "#/components/schemas/Kennel" }, { $ref: "#/components/schemas/House" }];
    });

    expect(renamed).toEqual([`breaking response.type.changed ${schemas}/Home/properties/street`]);
    expect(swapped).toEqual([
      `breaking response.variant.added ${schemas}/Pet/properties/home/oneOf/0`,
      `compatible response.variant.removed ${schemas}/Pet/properties/home/oneOf`,
    ]);
  });

  it("pairs variants without a discriminator by name, and a renamed one by its structure", () => {
    const before = base();
    before.components.schemas.Pet.properties.home = {
      anyOf: [{ $ref: "#/components/schemas/House" }, { $ref: "#/components/schemas/Shelter" }],
    };
    const after = structuredClone(before);
    after.components.schemas.Refuge = after.components.schemas.Shelter;
    delete after.components.schemas.Shelter;
    after.components.schemas.Pet.properties.home.anyOf = [
      { $ref: "#/components/schemas/Refuge" },
      { $ref: "#/components/schemas/House" },
      { type: "object", title: "Street", properties: { corner: { type: "string" } } },
    ];
    after.components.schemas.House.properties.rooms = { type: "integer" };

    expect(diffOpenApiDocuments(before, after).map((change) => `${change.code} ${change.path}`)).toEqual([
      `response.variant.added ${schemas}/Pet/properties/home/anyOf/2`,
      `response.property.added ${schemas}/House/properties/rooms`,
    ]);
  });

  it("compares a schema that contains itself without looping", () => {
    const found = changes((doc) => {
      const { Pet } = doc.components.schemas;
      Pet.properties.friends.items = { $ref: "#/components/schemas/Pet" };
      Pet.properties.mother = { $ref: "#/components/schemas/Pet" };
      Pet.properties.friends.maxItems = 3;
    });

    expect(found).toEqual([
      `compatible response.constraint.tightened ${schemas}/Pet/properties/friends/maxItems`,
      `compatible response.property.added ${schemas}/Pet/properties/mother`,
    ]);
  });

  it("reports security tightened when an alternative that was enough no longer is", () => {
    const found = changes((doc) => {
      doc.paths["/pets"].post.security = [{ session: ["pets.write", "pets.admin"] }, { apiToken: [] }, { staff: [] }];
      doc.paths["/pets/{petId}"].get.security = [{ session: [] }];
      doc.security = [{ session: [], apiToken: [] }];
      doc.components.securitySchemes.apiToken = { type: "http", scheme: "basic", description: "Changed." };
    });

    expect(found).toEqual([
      "breaking security.scheme.changed #/components/securitySchemes/apiToken",
      `breaking security.tightened ${pets}/get`,
      `breaking security.tightened ${pets}/post/security`,
      `breaking security.tightened ${pets}~1{petId}/get/security`,
      // An API token without the scope, and staff, are two new ways in.
      `compatible security.loosened ${pets}/post/security`,
      `compatible security.loosened ${pets}/post/security`,
    ]);
  });

  it("counts an added way in, and documentation, as compatible", () => {
    const found = changes((doc) => {
      doc.paths["/pets"].get.security = [{ session: [] }, {}];
      doc.paths["/pets"].get.summary = "Every pet";
      doc.paths["/pets"].get["x-mcp"] = true;
      doc.components.schemas.Pet.description = "A pet.";
      doc.components.schemas.Pet.properties.name.example = "Rex";
      doc.components.securitySchemes.session.description = "The cookie.";
    });

    expect(found).toEqual([
      `compatible documentation.changed ${schemas}/Pet`,
      `compatible documentation.changed ${schemas}/Pet/properties/name`,
      `compatible documentation.changed ${pets}/get`,
      `compatible security.loosened ${pets}/get/security`,
    ]);
  });

  it("compares a recursive choice of schemas whose member was renamed", () => {
    const tree = (branch: string) => {
      const document = base();
      const node = { $ref: "#/components/schemas/Node" };
      Object.assign(document.components.schemas, {
        Node: { oneOf: [{ $ref: "#/components/schemas/Leaf" }, { $ref: `#/components/schemas/${branch}` }] },
        Leaf: { type: "string" },
        [branch]: { type: "object", properties: { child: node } },
      });
      document.components.schemas.Pet.properties.tree = node;
      return document;
    };

    expect(diffOpenApiDocuments(tree("Branch"), tree("Group"))).toEqual([]);
  });

  it("refuses a path item that is a $ref, whose operations it would miss", () => {
    expect(() =>
      changes((doc) => {
        doc.paths["/pets"] = { $ref: "#/components/pathItems/Pets" };
      }),
    ).toThrow("Path item $ref is not supported: #/paths/~1pets");
  });

  it("reports a keyword it does not analyse as breaking rather than miss it", () => {
    const found = changes((doc) => {
      doc.components.schemas.NewPet.not = { required: ["id"] };
      doc.components.schemas.Owner.additionalProperties = false;
    });

    expect(found).toEqual([
      `breaking request.schema.changed ${schemas}/NewPet/not`,
      `breaking request.additionalProperties.tightened ${schemas}/Owner/additionalProperties`,
      `compatible response.additionalProperties.tightened ${schemas}/Owner/additionalProperties`,
    ]);
  });
});
