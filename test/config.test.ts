import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { checkConfig } from "../src/config.js";
import { defineConfig } from "../src/index.js";

const cli = resolve("src/cli.ts");
const entry = resolve("src/index.ts");

const shared = {
  openapi: "3.1.0",
  info: { title: "Shop", version: "1.0.0" },
  components: {
    schemas: {
      Pet: { type: "object", required: ["name"], properties: { name: { type: "string" }, kind: { type: "string" } } },
    },
  },
};

const pets = {
  paths: {
    "/pets": {
      get: {
        operationId: "petsList",
        tags: ["pets"],
        summary: "List pets",
        responses: {
          "200": {
            description: "OK",
            content: { "application/json": { schema: { $ref: "#/components/schemas/Pet" } } },
          },
        },
      },
      post: { operationId: "createPet", tags: ["pets"], responses: { "200": { description: "OK" } } },
    },
  },
};

interface Run {
  status: number | null;
  stdout: string;
  stderr: string;
}

function run(cwd: string, args: string[], input?: string): Run {
  const result = spawnSync("bun", [cli, ...args], { cwd, input, encoding: "utf8" });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}

describe("sdksmith.config", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "sdksmith-config-"));
    await mkdir(join(dir, "api"));
    await writeFile(join(dir, "api", "_shared.yaml"), JSON.stringify(shared));
    await writeFile(join(dir, "api", "pets.yaml"), JSON.stringify(pets));
    await writeFile(
      join(dir, "sdksmith.config.ts"),
      `import { defineConfig } from ${JSON.stringify(entry)};

export default defineConfig({
  input: "api",
  output: "generated",
  bundle: "openapi.json",
  singleFile: true,
  outputFile: "api.gen.ts",
  strictObjects: true,
  includeDocumentMetadata: false,
  lint: {
    operationId: { prefix: "file" },
    summary: true,
    custom: [
      (document, report) => {
        if (!document.servers) report({ rule: "servers", message: "The document names no server.", path: "#" });
      },
    ],
  },
  diff: { allow: ["response.property.removed@#/components/schemas/Pet/properties/kind"] },
});
`,
    );
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("generates and bundles from the config with no flags", async () => {
    const result = run(dir, []);

    expect(result).toEqual({ status: 0, stdout: "", stderr: "" });
    const generated = await readFile(join(dir, "generated", "api.gen.ts"), "utf8");
    expect(generated).toContain("export const PetSchema = /* @__PURE__ */ (() => (z.strictObject({");
    expect(generated).not.toContain("export const metadata");
    expect(JSON.parse(await readFile(join(dir, "openapi.json"), "utf8")).paths["/pets"].get.operationId).toBe(
      "petsList",
    );
  });

  it("lets a flag override the config's option", async () => {
    const result = run(dir, ["--output", "elsewhere", "--output-file", "other.ts", "--operation", "petsList"]);

    expect(result.status).toBe(0);
    const generated = await readFile(join(dir, "elsewhere", "other.ts"), "utf8");
    expect(generated).toContain("petsListOperation");
    expect(generated).not.toContain("createPetOperation");
    expect(generated).toContain("z.strictObject");
  });

  it("reads the config's paths relative to the config file", async () => {
    const elsewhere = await mkdtemp(join(tmpdir(), "sdksmith-cwd-"));
    await rm(join(dir, "generated"), { recursive: true, force: true });
    try {
      const result = run(elsewhere, ["--config", join(dir, "sdksmith.config.ts")]);

      expect(result.status).toBe(0);
      expect(await exists(join(dir, "generated", "api.gen.ts"))).toBe(true);
      expect(await exists(join(elsewhere, "generated"))).toBe(false);
    } finally {
      await rm(elsewhere, { recursive: true, force: true });
    }
  });

  it("ignores the config with --no-config", () => {
    const result = run(dir, ["--no-config"]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("--input is required");
  });

  it("loads a JSON config, and refuses an option it does not know", async () => {
    const other = await mkdtemp(join(tmpdir(), "sdksmith-json-"));
    try {
      await writeFile(
        join(other, "sdksmith.config.json"),
        JSON.stringify({ input: join(dir, "api"), bundle: "all.json" }),
      );
      expect(run(other, [])).toEqual({ status: 0, stdout: "", stderr: "" });
      expect(await exists(join(other, "all.json"))).toBe(true);

      await writeFile(join(other, "sdksmith.config.json"), JSON.stringify({ inptu: "api", strictObject: true }));
      const result = run(other, []);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("has options sdksmith does not know: inptu, strictObject.");
    } finally {
      await rm(other, { recursive: true, force: true });
    }
  });

  it("reports a config file that is missing or has no default export", async () => {
    const other = await mkdtemp(join(tmpdir(), "sdksmith-bad-"));
    try {
      await writeFile(join(other, "sdksmith.config.mjs"), "export const config = {};\n");

      expect(run(other, []).stderr).toContain("must have a default export");
      expect(run(other, ["--config", "nowhere.ts"]).stderr).toContain("Config file not found: nowhere.ts");
    } finally {
      await rm(other, { recursive: true, force: true });
    }
  });

  it("types a config with defineConfig and checks one loaded as data", () => {
    const config = defineConfig({ input: "api", lint: { summary: true } });

    expect(checkConfig(config, "config")).toBe(config);
    expect(() => checkConfig({ input: 1 }, "config")).toThrow("config: input must be a string.");
    expect(() => checkConfig([], "config")).toThrow("config must export an object of options.");
  });

  it("lints with the config's rules, one line per issue with its file and pointer", () => {
    const result = run(dir, ["lint"]);

    expect(result.status).toBe(1);
    expect(result.stdout.split("\n")).toEqual([
      "api: #: [servers] The document names no server.",
      "api/pets.yaml: #/paths/~1pets/post: [summary] The operation has no summary.",
      'api/pets.yaml: #/paths/~1pets/post/operationId: [operationId] "createPet" must start with "pets", after its file.',
      "",
    ]);
    expect(result.stderr).toBe("3 lint issues\n");
  });

  it("lints clean with exit code 0, and says so when there are no rules to lint with", async () => {
    const clean = join(dir, "clean.json");
    await writeFile(clean, JSON.stringify({ ...shared, servers: [{ url: "/" }], paths: {} }));

    expect(run(dir, ["lint", "--input", clean])).toEqual({ status: 0, stdout: "", stderr: "" });
    expect(run(dir, ["lint", "--no-config", "--input", clean]).stderr).toContain("sdksmith lint needs rules");
  });

  it("diffs against a base on standard input and fails on a breaking change", async () => {
    const before = structuredClone({ ...shared, ...pets });
    (before.components.schemas.Pet.properties as Record<string, unknown>).age = { type: "integer" };
    delete (before.paths["/pets"] as Record<string, unknown>).post;
    const result = run(dir, ["diff", "--base", "-"], JSON.stringify(before));

    expect(result.status).toBe(1);
    expect(result.stdout).toBe(
      'breaking response.property.removed #/components/schemas/Pet/properties/age Response property "age" was removed.\n',
    );
    expect(result.stderr).toBe("1 breaking, 1 compatible\n");
  });

  it("lists compatible changes with --all, and passes when each breaking change is allowed", async () => {
    const before = structuredClone({ ...shared, ...pets });
    (before.components.schemas.Pet.properties as Record<string, unknown>).age = { type: "integer" };
    delete (before.paths["/pets"] as Record<string, unknown>).post;
    await writeFile(join(dir, "base.yaml"), JSON.stringify(before));
    const result = run(dir, ["diff", "--base", "base.yaml", "--all", "--allow", "response.*@#/components/schemas/Pet"]);

    expect(result.status).toBe(0);
    expect(result.stdout.split("\n")).toEqual([
      'allowed response.property.removed #/components/schemas/Pet/properties/age Response property "age" was removed.',
      "compatible operation.added #/paths/~1pets/post POST /pets (createPet) was added.",
      "",
    ]);
    expect(result.stderr).toBe("0 breaking (and 1 allowed), 1 compatible\n");

    const shorter = run(dir, ["diff", "--base", "base.yaml", "--allow", "response.*@#/components/schemas/Pe"]);
    expect(shorter.status).toBe(1);
  });

  it("takes the allow-list from the config, and requires a base", async () => {
    const before = structuredClone({ ...shared, ...pets });
    before.components.schemas.Pet.properties.kind = { type: "string" };
    const after = structuredClone(before);
    delete (after.components.schemas.Pet.properties as Record<string, unknown>).kind;
    await writeFile(join(dir, "after.json"), JSON.stringify(after));

    const allowed = run(dir, ["diff", "--base", "-", "--input", "after.json"], JSON.stringify(before));
    expect(allowed.stdout).toStartWith("allowed response.property.removed #/components/schemas/Pet/properties/kind");
    expect(allowed.status).toBe(0);
    expect(run(dir, ["diff"]).stderr).toContain("--base is required");
    expect(run(dir, ["--base", "base.yaml"]).stderr).toContain("--base, --all and --allow belong to sdksmith diff");
  });
});
