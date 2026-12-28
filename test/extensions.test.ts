import { expect, it } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { convertOpenApiToZod } from "../src/index.js";
import { generated } from "./generated.js";

const responses = { 204: { description: "ok" } };
const doc = {
  openapi: "3.1.0",
  info: { title: "Test", version: "1", "x-logo": { url: "https://example.com/logo.png" }, "x-tags": ["keyword"] },
  components: {
    schemas: {
      State: {
        enum: ["active", "off"],
        "x-enum-varnames": ["Active", "Disabled"],
        "x-enum-descriptions": ["Active account", "Disabled */ user"],
        "x-tags": ["account"],
      },
      Private: { type: "string", "x-internal": true },
      Account: {
        type: "object",
        properties: { name: { type: "string" }, secret: { type: "integer", "x-internal": true } },
        required: ["secret", "name"],
      },
    },
    parameters: { hidden: { in: "header", name: "secret", schema: { type: "string" }, "x-internal": true } },
  },
  paths: {
    "/public": {
      parameters: [{ $ref: "#/components/parameters/hidden" }],
      get: {
        operationId: "get-public",
        responses,
        "x-code-samples": [{ lang: "Python", source: "print(1)" }],
        parameters: [
          { in: "query", name: "state", schema: { $ref: "#/components/schemas/State" } },
          { in: "query", name: "private", "x-internal": true, schema: { type: "string" } },
        ],
      },
      delete: { operationId: "remove", "x-internal": true, responses },
    },
    "/hidden": { "x-internal": true, get: { operationId: "hidden", responses } },
    "/other": { get: { operationId: "other", responses, "x-codeSamples": [{ lang: "typescript", source: "custom" }] } },
  },
};

it("exports enum members and descriptions, keyword and schema tags and MCP icons", async () => {
  const sdk = await generated(doc, { includeMcp: true });
  expect(sdk.StateValues.Active).toBe("active");
  expect(sdk.StateSchema.parse("off")).toBe(sdk.StateValues.Disabled);
  expect(sdk.StateSchema.safeParse("Active").success).toBe(false);
  expect(sdk.StateSchema.description).toContain("Disabled */ user");
  expect(sdk.schemaTags).toEqual({ State: ["account"] });
  expect(sdk.openApiMetadata.info.tags).toEqual(["keyword"]);
  expect(sdk.mcpServerInfo.icons).toEqual([{ src: sdk.openApiMetadata.info.logo.url }]);
  expect(JSON.stringify(sdk.createMcpServer({ baseUrl: "https://example.com" }).listTools())).toContain(
    "Active account",
  );
  const filtered = await generated(doc, { includeTags: ["account"] });
  expect(filtered.StateSchema.parse("active")).toBe("active");
  expect(filtered.AccountSchema).toBeUndefined();
  expect(filtered.routes).toHaveLength(0);
});

it("warns about bad enum extensions without changing validation", async () => {
  const input = {
    ...doc,
    components: {
      ...doc.components,
      schemas: {
        ...doc.components.schemas,
        State: { enum: [1, 2], "x-enum-varnames": ["One"], "x-enum-descriptions": [] },
      },
    },
  };
  expect(convertOpenApiToZod(input).diagnostics.filter((d) => d.code === "unsupported.enumExtension")).toHaveLength(2);
  const { StateSchema } = await generated(input);
  expect(StateSchema.parse(2)).toBe(2);
  expect(StateSchema.safeParse(3).success).toBe(false);
});

it("removes internal declarations, required entries and parameter references only when requested", async () => {
  const sdk = await generated(doc, { includeInternal: false });
  expect(sdk.PrivateSchema).toBeUndefined();
  expect(sdk.AccountSchema.parse({ name: "n", secret: 2 })).toEqual({ name: "n" });
  expect(sdk.routes.map((route: { operationId: string }) => route.operationId)).toEqual(["other", "get-public"]);
  expect(sdk.getpublicOperation.request.headers).toBeUndefined();
  expect(sdk.getpublicOperation.request.query.parse({ private: "x" })).toEqual({});
  const all = await generated(doc);
  expect(all.AccountSchema.safeParse({ name: "n" }).success).toBe(false);
  expect(all.routes).toHaveLength(4);
  const result = convertOpenApiToZod(
    {
      ...doc,
      components: {
        ...doc.components,
        schemas: { ...doc.components.schemas, Broken: { $ref: "#/components/schemas/Private" } },
      },
    },
    { includeInternal: false },
  );
  expect(result.diagnostics).toContainEqual(expect.objectContaining({ level: "error", code: "invalid.ref" }));
});

it("excludes internal items from the CLI bundle and ignores sample extensions in generated code", async () => {
  const { outputs } = convertOpenApiToZod(doc, { includeClient: true });
  expect(outputs.filter((o) => o.contents.includes("print(1)")).map((o) => o.path)).toEqual([]);
  const dir = await mkdtemp(join(tmpdir(), "sdksmith-"));
  try {
    const input = join(dir, "in.json");
    const bundle = join(dir, "bundle.json");
    await writeFile(input, JSON.stringify(doc));
    const proc = Bun.spawn(["bun", "src/cli.ts", "--input", input, "--bundle", bundle, "--exclude-internal"]);
    expect(await proc.exited).toBe(0);
    const { paths } = JSON.parse(await readFile(bundle, "utf8"));
    expect(paths["/hidden"]).toBeUndefined();
    expect(paths["/public"].get["x-code-samples"]).toHaveLength(1);
    expect(paths["/other"].get["x-codeSamples"]).toEqual([{ lang: "typescript", source: "custom" }]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it("filters internal paths, nested callbacks and chained references in the public bundle", async () => {
  const hidden = { "x-internal": true, operationId: "secretOp", responses };
  const params = [{ $ref: "#/components/parameters/A" }];
  const inner = {
    "{$request.body#/url}": { post: hidden, parameters: params, put: { responses, parameters: params } },
  };
  const callback = { "{$request.body#/url}": { post: { responses, callbacks: { inner } } } };
  const input = {
    openapi: "3.2.0",
    paths: {
      "/public": {
        post: {
          operationId: "start",
          responses,
          callbacks: { callback, shared: { $ref: "#/components/callbacks/Notify" } },
        },
      },
      "/private": { $ref: "#/components/pathItems/A" },
    },
    components: {
      callbacks: { Notify: inner },
      pathItems: { B: { "x-internal": true, get: hidden }, A: { $ref: "#/components/pathItems/B" } },
      parameters: {
        A: { $ref: "#/components/parameters/B" },
        B: { "x-internal": true, name: "private", in: "header", schema: { type: "string" } },
      },
    },
  };
  const dir = await mkdtemp(join(tmpdir(), "sdksmith-public-"));
  try {
    const file = join(dir, "openapi.json");
    const bundle = join(dir, "bundle.json");
    await writeFile(file, JSON.stringify(input));
    const proc = Bun.spawn(["bun", "src/cli.ts", "--input", file, "--bundle", bundle, "--exclude-internal"]);
    expect(await proc.exited).toBe(0);
    const result = JSON.parse(await readFile(bundle, "utf8"));
    expect(result.paths["/private"]).toBeUndefined();
    expect(result.components.pathItems).toEqual({});
    expect(result.components.parameters).toEqual({});
    const url = "{$request.body#/url}";
    for (const entry of [
      result.components.callbacks.Notify,
      result.paths["/public"].post.callbacks.callback[url].post.callbacks.inner,
    ]) {
      expect(entry[url]).toEqual({ parameters: [], put: { responses, parameters: [] } });
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
