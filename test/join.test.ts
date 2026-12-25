import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { convertOpenApiToZod } from "../src/index.js";
import { JoinError, joinOpenApiDocuments } from "../src/join.js";
import { sourceOf } from "../src/json.js";
import { loadOpenApiDocument, loadOpenApiSource } from "../src/loader.js";

const cli = resolve("src/cli.ts");

const shared = {
  openapi: "3.1.0",
  info: { title: "Shop", version: "1.0.0" },
  security: [{ session: [] }],
  tags: [{ name: "pets", description: "Pets." }],
  components: {
    securitySchemes: { session: { type: "apiKey", in: "cookie", name: "sid" } },
    schemas: { Error: { type: "object", properties: { code: { type: "string" } } } },
  },
};

const pets = {
  tags: [{ name: "pets", description: "Pets." }],
  paths: {
    "/pets": { get: { operationId: "petsList", responses: { "200": { description: "OK" } } } },
    "/pets/{petId}": {
      parameters: [{ name: "petId", in: "path", required: true, schema: { type: "string" } }],
      get: { operationId: "petsGet", responses: { "200": { description: "OK" } } },
    },
  },
  components: { schemas: { Pet: { type: "object", properties: { name: { type: "string" } } } } },
};

const orders = {
  tags: [{ name: "orders" }],
  paths: {
    "/pets/{petId}": { delete: { operationId: "ordersCancel", responses: { "200": { description: "OK" } } } },
    "/orders": { post: { operationId: "ordersCreate", responses: { "200": { description: "OK" } } } },
  },
  components: { schemas: { Order: { type: "object" } } },
};

function conflictsOf(parts: { file: string; document: unknown }[]): string[] {
  try {
    joinOpenApiDocuments(parts);
  } catch (error) {
    if (error instanceof JoinError) {
      return error.conflicts.map((conflict) => `${conflict.files.join("+")} ${conflict.path} ${conflict.message}`);
    }
    throw error;
  }
  return [];
}

describe("joinOpenApiDocuments", () => {
  it("refuses a __proto__ key and leaves every other object as it was", () => {
    for (const text of ['{"components":{"__proto__":{"polluted":1}}}', '{"paths":{"__proto__":{"polluted":1}}}']) {
      expect(conflictsOf([{ file: "a.json", document: JSON.parse(text) }])).toContain(
        "a.json # has a key named __proto__.",
      );
    }
    expect({}).not.toHaveProperty("polluted");
  });

  const parts = [
    { file: "api/_shared.yaml", document: shared },
    { file: "api/orders.yaml", document: orders },
    { file: "api/pets.yaml", document: pets },
  ];

  it("merges the paths, components and tags of every file into one document", () => {
    const { document } = joinOpenApiDocuments(parts);

    expect(Object.keys(document)).toEqual(["openapi", "info", "security", "tags", "paths", "components"]);
    expect(document.tags).toEqual([{ name: "pets", description: "Pets." }, { name: "orders" }]);
    expect(Object.keys(document.paths as object)).toEqual(["/pets/{petId}", "/orders", "/pets"]);
    expect(Object.keys((document.components as { schemas: object }).schemas)).toEqual(["Error", "Order", "Pet"]);
  });

  it("merges the operations two files add to one path", () => {
    const { document } = joinOpenApiDocuments(parts);
    const pathItem = (document.paths as Record<string, Record<string, unknown>>)["/pets/{petId}"]!;

    expect(Object.keys(pathItem)).toEqual(["delete", "parameters", "get"]);
  });

  it("records the file each operation and component came from, outside the document", () => {
    const { document, sources } = joinOpenApiDocuments(parts);

    expect(sources.get("#/paths/~1pets~1{petId}/get")).toBe("api/pets.yaml");
    expect(sources.get("#/paths/~1pets~1{petId}/delete")).toBe("api/orders.yaml");
    expect(sources.get("#/components/schemas/Order")).toBe("api/orders.yaml");
    expect(sourceOf(sources, "#/components/schemas/Pet/properties/name")).toBe("api/pets.yaml");
    expect(sourceOf(sources, "#/info/title")).toBe("api/_shared.yaml");
    expect(JSON.stringify(document)).not.toContain("api/");
  });

  it("keeps the root keys in one order whatever file states them", () => {
    const { document } = joinOpenApiDocuments([
      { file: "a.yaml", document: { "x-audience": "public", paths: {}, components: {} } },
      { file: "b.yaml", document: { servers: [{ url: "/" }], info: shared.info, openapi: "3.1.0" } },
    ]);

    expect(Object.keys(document)).toEqual(["openapi", "info", "servers", "paths", "components", "x-audience"]);
  });

  it("accepts a root value or component that two files define the same way", () => {
    const { document } = joinOpenApiDocuments([
      { file: "a.yaml", document: shared },
      { file: "b.yaml", document: { info: { version: "1.0.0", title: "Shop" }, components: shared.components } },
      { file: "empty.yaml", document: null },
    ]);

    expect(document.info).toEqual(shared.info);
  });

  it("reports every conflict in one error, each with its files and pointer", () => {
    const conflicts = conflictsOf([
      { file: "a.yaml", document: pets },
      {
        file: "b.yaml",
        document: {
          info: { title: "One", version: "1" },
          tags: [{ name: "pets", description: "Other." }],
          paths: { "/pets": { get: { operationId: "again", responses: {} } }, "/pets/{petId}": { parameters: [] } },
          components: { schemas: { Pet: { type: "string" } } },
        },
      },
      { file: "c.yaml", document: { info: { title: "Two", version: "1" } } },
      { file: "d.yaml", document: ["not", "a", "document"] },
    ]);

    expect(conflicts).toEqual([
      'a.yaml+b.yaml #/tags/0 defines the tag "pets" differently in each file.',
      "a.yaml+b.yaml #/paths/~1pets/get is defined in both files.",
      "a.yaml+b.yaml #/paths/~1pets~1{petId}/parameters is defined in both files.",
      "a.yaml+b.yaml #/components/schemas/Pet is defined differently in each file.",
      "b.yaml+c.yaml #/info is defined differently in each file.",
      "d.yaml # is not an OpenAPI object.",
      " #/openapi is not in any file.",
    ]);
  });

  it("names the files and pointers in the error's message", () => {
    expect(() => joinOpenApiDocuments([{ file: "only.yaml", document: { paths: {} } }])).toThrow(
      "The OpenAPI files do not join into one document:\n  #/openapi: is not in any file.\n  #/info: is not in any file.",
    );
  });
});

describe("a directory as input", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "sdksmith-join-"));
    await mkdir(join(dir, "api", "drafts"), { recursive: true });
    await writeFile(join(dir, "api", "_shared.json"), JSON.stringify(shared));
    await writeFile(join(dir, "api", "pets.yaml"), JSON.stringify(pets));
    await writeFile(join(dir, "api", "orders.yml"), JSON.stringify(orders));
    await writeFile(join(dir, "api", "README.md"), "Not a document.");
    await writeFile(join(dir, "api", "drafts", "later.yaml"), "paths: { /later: {} }");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("joins the OpenAPI files directly inside it, shared files first and then by name", async () => {
    const source = await loadOpenApiSource(join(dir, "api"));
    const document = source.document as { paths: object };

    expect(Object.keys(document.paths)).toEqual(["/pets/{petId}", "/orders", "/pets"]);
    expect(source.fileOf("#/paths/~1orders/post")).toBe(join(dir, "api", "orders.yml"));
    expect(source.fileOf("#/components/securitySchemes/session/type")).toBe(join(dir, "api", "_shared.json"));
  });

  it("reports one file as the source of everything in a single-file input", async () => {
    const file = join(dir, "api", "_shared.json");
    const source = await loadOpenApiSource(file);

    expect(source.document).toEqual(shared);
    expect(source.fileOf("#/info")).toBe(file);
  });

  it("refuses a directory with no OpenAPI files", async () => {
    await mkdir(join(dir, "none"));
    await expect(loadOpenApiDocument(join(dir, "none"))).rejects.toThrow("No OpenAPI files");
  });

  it("writes the same bundle on every run, and does not read it back as a source", async () => {
    const bundle = join(dir, "api", "openapi.json");
    const run = () => spawnSync("bun", [cli, "--no-config", "--input", join(dir, "api"), "--bundle", bundle]);

    expect(run().stderr.toString()).toBe("");
    const first = await readFile(bundle, "utf8");
    expect(run().status).toBe(0);
    const second = await readFile(bundle, "utf8");

    expect(second).toBe(first);
    expect(first.endsWith("}\n")).toBe(true);
    expect(first.startsWith('{\n  "openapi": "3.1.0",\n  "info": {')).toBe(true);
    expect(JSON.parse(first)).toEqual((await loadOpenApiSource(join(dir, "api"), { exclude: [bundle] })).document);
  });

  it("generates the same code from a directory as from its bundle", async () => {
    const bundle = join(dir, "bundle.json");
    const output = join(dir, "generated");
    const run = spawnSync("bun", [
      cli,
      "--no-config",
      "--input",
      join(dir, "api"),
      "--bundle",
      bundle,
      "--output",
      output,
    ]);

    expect(run.status).toBe(0);
    const fromBundle = convertOpenApiToZod(await loadOpenApiDocument(bundle));
    for (const file of fromBundle.outputs) {
      expect(await readFile(join(output, file.path), "utf8")).toBe(file.contents);
    }
  });

  it("fails the CLI with every conflict when the files do not join", async () => {
    const broken = join(dir, "broken");
    await mkdir(broken);
    await writeFile(join(broken, "a.yaml"), JSON.stringify({ ...shared, ...pets }));
    await writeFile(join(broken, "b.yaml"), JSON.stringify(pets).replace("petsList", "petsListAgain"));
    const run = spawnSync("bun", [cli, "--no-config", "--input", broken, "--output", join(dir, "never")]);

    expect(run.status).toBe(1);
    expect(run.stderr.toString()).toContain(`${join(broken, "a.yaml")}: ${join(broken, "b.yaml")}: #/paths/~1pets/get`);
    expect(run.stderr.toString()).toContain("#/paths/~1pets~1{petId}/parameters: is defined in both files.");
  });
});
