import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import YAML from "yaml";
import { applyOverlay } from "../src/overlays/index.js";
import { loadOpenApiSource } from "../src/loader.js";

const info = { title: "Overlay", version: "1.0.0" };
const ok = { 200: { description: "OK" } };

/** A document to read any path of. */
interface Tree {
  [field: string]: Tree;
}

/** Applies the actions as one overlay, and returns the changed document. */
async function apply(document: unknown, actions: unknown[], more: object = {}): Promise<Tree> {
  const result = await applyOverlay(document, { overlay: "1.2.0", info, actions, ...more });
  expect(result.warnings).toEqual([]);
  return result.document as Tree;
}

function items() {
  return {
    openapi: "3.2.0",
    info: { title: "Example API", version: "1.0.0" },
    paths: {
      "/items": { get: { responses: structuredClone(ok) } },
      "/some-items": { delete: { responses: structuredClone(ok) } },
    },
  };
}

describe("the examples of the Overlay Specification", () => {
  it("merges an update that mirrors the document, and leaves the document it was given alone", async () => {
    const document = { openapi: "3.2.0", info: { title: "Pets" }, paths: { "/pets": { get: { tags: ["pets"] } } } };
    const before = structuredClone(document);
    const update = {
      info: { "x-overlay-applied": "structured-overlay" },
      paths: {
        "/": { summary: "The root resource", get: { summary: "Retrieve the root resource" } },
        "/pets": { get: { summary: "Retrieve a list of pets", "x-rate-limit": 100, tags: ["animals"] } },
      },
    };
    expect(await apply(document, [{ target: "$", update }])).toEqual({
      openapi: "3.2.0",
      info: { title: "Pets", "x-overlay-applied": "structured-overlay" },
      paths: {
        "/pets": { get: { tags: ["pets", "animals"], summary: "Retrieve a list of pets", "x-rate-limit": 100 } },
        "/": { summary: "The root resource", get: { summary: "Retrieve the root resource" } },
      },
    });
    expect(document).toEqual(before);
  });

  it("replaces a primitive, and merges into one object", async () => {
    const document = {
      paths: { "/foo": { get: { description: "old" } }, "/bar": { get: { description: "old" } } },
    };
    const result = await apply(document, [
      { target: "$.paths['/foo'].get.description", update: "This is the new description" },
      { target: "$.paths['/bar']", update: { post: { description: "A child object", "x-safe": false } } },
    ]);
    expect(result.paths).toEqual({
      "/foo": { get: { description: "This is the new description" } },
      "/bar": { get: { description: "old" }, post: { description: "A child object", "x-safe": false } },
    });
  });

  it("updates every node a wildcard or a filter selects", async () => {
    const filter = { name: "filter", in: "query" };
    const document = {
      paths: {
        "/a": { get: { parameters: [{ name: "filter", in: "header" }, { ...filter }] }, post: {} },
        "/b": { get: {} },
      },
    };
    const schema = { $ref: "#/components/schemas/filterSchema" };
    const result = await apply(document, [
      { target: "$.paths.*.get", update: { "x-safe": true } },
      { target: "$.paths.*.get.parameters[?@.name=='filter' && @.in=='query']", update: { schema } },
    ]);
    expect(result.paths).toEqual({
      "/a": {
        get: {
          parameters: [
            { name: "filter", in: "header" },
            { ...filter, schema },
          ],
          "x-safe": true,
        },
        post: {},
      },
      "/b": { get: { "x-safe": true } },
    });
  });

  it("appends to arrays, and removes items from them", async () => {
    const dummy = { name: "dummy", in: "query" };
    const document = {
      paths: {
        "/a": { get: { tags: ["dummy", "a", "dummy"], parameters: [{ ...dummy }, { name: "kept" }, { ...dummy }] } },
        "/b": { get: { parameters: [] } },
      },
    };
    const added = { name: "newParam", in: "query" };
    const result = await apply(document, [
      { target: "$.paths.*.get.parameters", update: added },
      { target: "$.paths.*.get.parameters[?@.name == 'dummy']", remove: true },
      { target: "$.paths.*.get.tags[?@ == 'dummy']", remove: true },
      { target: "$.paths['/b'].get.parameters", update: [{ name: "one" }, { name: "two" }] },
    ]);
    expect(result.paths["/a"].get).toEqual({ tags: ["a"], parameters: [{ name: "kept" }, added] });
    expect(result.paths["/b"].get.parameters).toEqual([added, { name: "one" }, { name: "two" }]);
  });

  it("applies a trait where the document asks for it", async () => {
    const paged = { "x-oai-traits": ["paged"], responses: ok };
    const id = { name: "id", in: "path", required: true };
    const document = {
      paths: {
        "/items": { get: { ...paged } },
        "/items/{id}/subitems": { get: { ...paged, parameters: [id] } },
        "/other": { get: { responses: ok } },
      },
    };
    const parameters = [
      { name: "top", in: "query" },
      { name: "skip", in: "query" },
    ];
    const target = "$.paths[?(@.get['x-oai-traits'][?(@ == 'paged')])].get";
    const result = await apply(document, [{ target, update: { parameters } }]);
    expect(result.paths["/items"].get.parameters).toEqual(parameters);
    expect(result.paths["/items/{id}/subitems"].get.parameters).toEqual([id, ...parameters]);
    expect(result.paths["/other"].get).toEqual({ responses: ok });
  });

  it("copies a node into another, and moves it with an update before and a remove after", async () => {
    const copied = await apply(items(), [{ target: '$.paths["/some-items"]', copy: '$.paths["/items"]' }]);
    expect(copied.paths["/some-items"]).toEqual({ delete: { responses: ok }, get: { responses: ok } });

    const moved = await apply(items(), [
      { target: "$.paths", update: { "/new-items": {} } },
      { target: '$.paths["/new-items"]', copy: '$.paths["/items"]' },
      { target: '$.paths["/items"]', remove: true },
    ]);
    expect(Object.keys(moved.paths)).toEqual(["/some-items", "/new-items"]);
    expect(moved.paths["/new-items"]).toEqual({ get: { responses: ok } });
  });

  it("applies a reusable action to the target of each reference, whose own fields come first", async () => {
    const notFound = { 404: { description: "Not Found" } };
    const components = {
      actions: { errorResponse: { description: "Adds an error response", fields: { update: notFound } } },
    };
    const $ref = "#/components/actions/errorResponse";
    const gone = { 404: { description: "Gone for good" } };
    const result = await apply(
      items(),
      [
        { $ref, target: "$.paths['/items'].get.responses" },
        { $ref, target: "$.paths['/some-items'].delete.responses", update: gone },
      ],
      { components },
    );
    expect(result.paths["/items"].get.responses).toEqual({ ...ok, ...notFound });
    expect(result.paths["/some-items"].delete.responses).toEqual({ ...ok, ...gone });
  });
});

describe("an overlay's actions", () => {
  it("apply in order, each to what the one before left", async () => {
    const result = await apply({ info: { title: "old" } }, [
      { target: "$.info", remove: true },
      { target: "$", update: { info: { title: "new" } } },
      { target: "$.info.title", update: "newer" },
    ]);
    expect(result).toEqual({ info: { title: "newer" } });
  });

  it("remove nodes inside one another, and several of one array, whatever their order", async () => {
    const document = {
      list: [0, 1, 2, 3, 4],
      nested: { list: [{ drop: true, inner: [{ drop: true }] }, { keep: 1 }] },
    };
    const result = await apply(document, [
      { target: "$.list[3, 0, 3, 1]", remove: true },
      { target: "$..[?@.drop == true]", remove: true },
    ]);
    expect(result).toEqual({ list: [2, 4], nested: { list: [{ keep: 1 }] } });
  });

  it("remove with remove: true, whatever else they have", async () => {
    const result = await apply({ a: { b: 1 }, c: 2 }, [{ target: "$.a", remove: true, update: { d: 1 }, copy: "$.c" }]);
    expect(result).toEqual({ c: 2 });
  });

  it("give each target a copy of its own", async () => {
    const result = await apply({ a: {}, b: {} }, [
      { target: "$.*", update: { list: [1] } },
      { target: "$.a.list", update: 2 },
    ]);
    expect(result).toEqual({ a: { list: [1, 2] }, b: { list: [1] } });
  });

  it("change each use of a YAML anchor once, in the document and in the overlay", async () => {
    const document = YAML.parse(`
      paths:
        /a: { get: { parameters: &paging [{ name: page }] } }
        /b: { get: { parameters: *paging } }
    `);
    const overlay = YAML.parse(`
      overlay: 1.2.0
      info: { title: Anchors, version: 1.0.0 }
      actions:
        - target: $.paths.*.get.parameters
          update: &size { name: size }
        - target: $.paths.*.get
          update: { x-first: *size, x-second: *size }
        - target: $.paths['/a'].get['x-first']
          update: { changed: true }
    `);
    const { document: result } = await applyOverlay(document, overlay);
    const parameters = [{ name: "page" }, { name: "size" }];
    expect(result).toEqual({
      paths: {
        "/a": { get: { parameters, "x-first": { name: "size", changed: true }, "x-second": { name: "size" } } },
        "/b": { get: { parameters, "x-first": { name: "size" }, "x-second": { name: "size" } } },
      },
    });
  });

  it("warn when they change nothing", async () => {
    const document = { info: { title: "API" } };
    const actions = [
      { target: "$.paths['/missing']", update: { get: {} } },
      { target: "$.info", update: { a: 1 }, copy: "$.info" },
      { target: "$.info", description: "Nothing to do" },
      { target: "$.info", remove: false },
    ];
    const result = await applyOverlay(document, { overlay: "1.1.0", info, actions }, "public.overlay.yaml");
    expect(result.document).toEqual(document);
    expect(result.warnings).toEqual([
      {
        level: "warning",
        code: "overlay.noEffect",
        path: "public.overlay.yaml#/actions/0",
        message: "The target selects nothing: $.paths['/missing']",
      },
      {
        level: "warning",
        code: "overlay.noEffect",
        path: "public.overlay.yaml#/actions/1",
        message: "The action has both update and copy, so it does neither.",
      },
      {
        level: "warning",
        code: "overlay.noEffect",
        path: "public.overlay.yaml#/actions/2",
        message: "The action has no update, copy or remove.",
      },
      {
        level: "warning",
        code: "overlay.noEffect",
        path: "public.overlay.yaml#/actions/3",
        message: "The action has no update, copy or remove.",
      },
    ]);
  });

  it("fail on what the specification calls an error", async () => {
    const document = { info: { title: "API", tags: ["a"], contact: { name: "x" } }, paths: {}, list: [1, { a: 1 }] };
    const failure = (action: unknown, more: object = {}) =>
      applyOverlay(document, { overlay: "1.2.0", info, actions: [action], ...more }, "o.yaml").then(
        () => "no error",
        (error: Error) => error.message,
      );
    const merge = (update: unknown) => failure({ target: "$.info", update });
    expect(await merge({ tags: "b" })).toBe(
      'o.yaml#/actions/0: "tags" is array in the document and primitive in the overlay.',
    );
    expect(await merge({ contact: ["x"] })).toContain('"contact" is object in the document and array');
    expect(await merge({ title: { en: "API" } })).toContain('"title" is primitive in the document and object');
    expect(await merge("text")).toBe(
      "o.yaml#/actions/0: the target selects object nodes, so update must be an object.",
    );
    expect(await merge(JSON.parse('{ "__proto__": { "polluted": true } }'))).toContain("__proto__");
    expect(Object.hasOwn(Object.prototype, "polluted")).toBe(false);

    expect(await failure({ target: "$.list.*", update: 1 })).toBe(
      "o.yaml#/actions/0: the target selects primitive and object nodes; it must select nodes of one kind.",
    );
    expect(await failure({ target: "$.list[0]", update: {} })).toContain("so update must be a primitive value");
    expect(await failure({ target: "$.list[0]", copy: "$.paths" })).toContain("what copy selects must be a primitive");
    expect(await failure({ target: "$.paths", copy: "$.list.*" })).toBe(
      "o.yaml#/actions/0: copy must select one node, and $.list.* selects 2.",
    );
    expect(await failure({ target: "$.paths", copy: "$.missing" })).toContain("selects 0");
    expect(await failure({ target: "$", remove: true })).toContain("the document itself");
    expect(await failure({ target: "$.paths[?(@.a = 1)]", remove: true })).toStartWith(
      "o.yaml#/actions/0: target $.paths[?(@.a = 1)] is not a JSONPath of RFC 9535: ",
    );
    expect(await failure({ target: "$.paths", copy: "paths" })).toContain("copy paths is not a JSONPath");
    expect(await failure({ update: {} })).toContain('needs a "target"');
    expect(await failure({ target: "$.paths", remove: "yes" })).toContain('"remove" must be true or false');
    expect(await failure({ target: "$.paths", copy: 1 })).toContain('"copy" must be a JSONPath');
    expect(await failure("remove everything")).toContain("an action must be an object");
    expect(await failure({ $ref: "#/components/actions/none", target: "$.paths" })).toContain("does not");
    const targeted = { components: { actions: { "a/b": { fields: { target: "$", update: {} } } } } };
    expect(await failure({ $ref: "#/components/actions/a~1b", target: "$.paths" }, targeted)).toContain(
      'the reusable action "a/b" has a target',
    );
    // A target that selects nothing is not looked at any further.
    expect(await failure({ target: "$.missing", update: 1 })).toBe("no error");
  });

  it("are not applied from a document that is not an overlay", async () => {
    const failure = (overlay: unknown) => applyOverlay({}, overlay, "o.yaml");
    await expect(failure({ openapi: "3.1.0", info, paths: {} })).rejects.toThrow("o.yaml: not an Overlay document");
    await expect(failure({ overlay: "2.0.0", info, actions: [{ target: "$" }] })).rejects.toThrow("1.x version");
    await expect(failure({ overlay: "1.0.0", info, actions: [] })).rejects.toThrow("at least one action");
    await expect(failure({ overlay: "1.0.0", info })).rejects.toThrow("at least one action");
    await expect(failure(null)).rejects.toThrow("not an Overlay document");
  });
});

describe("--overlay", () => {
  const cli = resolve("src/cli.ts");
  const document = {
    openapi: "3.1.0",
    info: { title: "Shop", version: "1.0.0" },
    paths: {
      "/pets": { get: { operationId: "petsList", summary: "List pets", responses: ok } },
      "/admin": { get: { operationId: "adminGet", responses: ok } },
    },
  };
  const publicOverlay = {
    overlay: "1.2.0",
    info: { title: "Public", version: "1.0.0" },
    actions: [
      { target: "$.paths['/admin']", remove: true },
      { target: "$.paths['/gone']", remove: true },
    ],
  };
  const titleOverlay = { overlay: "1.0.0", info, actions: [{ target: "$.info.title", update: "Shop, for everyone" }] };
  let dir: string;

  const run = (...args: string[]) => {
    const result = spawnSync("bun", [cli, ...args], { cwd: dir, encoding: "utf8" });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr };
  };
  const bundled = async () => JSON.parse(await readFile(join(dir, "bundle.json"), "utf8"));

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "sdksmith-overlay-"));
    await mkdir(join(dir, "api"));
    await writeFile(join(dir, "api", "openapi.yaml"), YAML.stringify(document));
    await writeFile(join(dir, "api", "public.overlay.yaml"), YAML.stringify(publicOverlay));
    await writeFile(join(dir, "title.overlay.json"), JSON.stringify(titleOverlay));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("changes what is generated and bundled, in the order given, and says which actions did nothing", async () => {
    const overlays = ["--overlay", "api/public.overlay.yaml", "--overlay", "title.overlay.json"];
    const result = run("--input", "api/openapi.yaml", "--output", "out", "--bundle", "bundle.json", ...overlays);
    expect(result.stderr).toContain(
      "warning overlay.noEffect api/public.overlay.yaml#/actions/1 The target selects nothing: $.paths['/gone']",
    );
    expect(result.status).toBe(0);
    const bundle = await bundled();
    expect(Object.keys(bundle.paths)).toEqual(["/pets"]);
    expect(bundle.info.title).toBe("Shop, for everyone");
    const operations = await readFile(join(dir, "out", "api", "operations.ts"), "utf8");
    expect(operations).toContain("petsListOperation");
    expect(operations).not.toContain("adminGet");

    const strict = run("--input", "api/openapi.yaml", "--bundle", "bundle.json", ...overlays, "--fail-on-warning");
    expect(strict.status).toBe(1);
  });

  it("leaves an overlay in the input directory out of the join, and takes the config's overlays", async () => {
    const config = { input: "api", bundle: "bundle.json", overlays: ["api/public.overlay.yaml"] };
    await writeFile(join(dir, "sdksmith.config.json"), JSON.stringify(config));
    expect(run().status).toBe(0);
    expect(Object.keys((await bundled()).paths)).toEqual(["/pets"]);

    // A flag is instead of the config's list.
    expect(run("--overlay", "title.overlay.json").status).toBe(0);
    expect(await bundled()).toMatchObject({ info: { title: "Shop, for everyone" }, paths: document.paths });

    await writeFile(
      join(dir, "sdksmith.config.json"),
      JSON.stringify({ ...config, overlays: "api/public.overlay.yaml" }),
    );
    expect(run().stderr).toContain("overlays must be a list of file paths");
  });

  it("applies to the document that lint, diff and test read", async () => {
    const config = { input: "api", overlays: ["api/public.overlay.yaml"], lint: { summary: true } };
    await writeFile(join(dir, "sdksmith.config.json"), JSON.stringify(config));
    const lint = run("lint");
    expect(lint.stdout).toBe("");
    expect(lint.status).toBe(0);
    expect(run("lint", "--overlay", "title.overlay.json").stdout).toContain("#/paths/~1admin/get: [summary]");

    await writeFile(join(dir, "base.json"), JSON.stringify(document));
    const diff = run("diff", "--base", "base.json");
    expect(diff.stdout).toContain("/admin");
    expect(diff.status).toBe(1);
    expect(run("diff", "--base", "base.json", "--overlay", "title.overlay.json").status).toBe(0);

    // An action that changes nothing fails each of them with --fail-on-warning.
    await writeFile(
      join(dir, "pets.json"),
      JSON.stringify({ ...document, paths: { "/pets": document.paths["/pets"] } }),
    );
    expect(run("diff", "--base", "pets.json").status).toBe(0);
    expect(run("diff", "--base", "pets.json", "--fail-on-warning").status).toBe(1);
    expect(run("lint", "--fail-on-warning").status).toBe(1);

    const listed = run("test", "--list", "--synthesize-examples", "--base-url", "http://localhost:1");
    expect(listed.stdout).toContain("/pets");
    expect(listed.stdout).not.toContain("/admin");
    expect(listed.stderr).toContain("warning overlay.noEffect");
    const all = run(
      "test",
      "--list",
      "--synthesize-examples",
      "--base-url",
      "http://localhost:1",
      "--overlay",
      "title.overlay.json",
    );
    expect(all.stdout).toContain("/admin");
  });

  it("names the overlay and the action that can't be applied", () => {
    const broken = run("--input", "api", "--bundle", "bundle.json", "--overlay", "api/openapi.yaml");
    expect(broken.stderr).toContain("api/openapi.yaml: not an Overlay document");
    expect(broken.status).toBe(1);
    expect(run("--input", "api", "--bundle", "bundle.json", "--overlay", "none.yaml").status).toBe(1);
  });

  it("is applied by the loader, to one file or a directory", async () => {
    const overlays = [join(dir, "api", "public.overlay.yaml")];
    const file = await loadOpenApiSource(join(dir, "api", "openapi.yaml"), { overlays });
    const directory = await loadOpenApiSource(join(dir, "api"), { overlays });
    for (const source of [file, directory]) {
      expect(Object.keys((source.document as typeof document).paths)).toEqual(["/pets"]);
      expect(source.warnings.map(({ path }) => path)).toEqual([`${overlays[0]}#/actions/1`]);
    }
    expect((await loadOpenApiSource(join(dir, "api"))).warnings).toEqual([]);
  });
});
