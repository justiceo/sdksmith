import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { close, freeUrl, listen } from "./ports.js";

const cli = resolve("src/cli.ts");
const links = resolve("test/testing-fixtures/links.yaml");
const fixtureServer = resolve("test/testing-fixtures/servers/server.mjs");

let directory: string;
let api: http.Server;
let baseUrl: string;
let requests: string[];

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "sdksmith-test-"));
  requests = [];
  api = http.createServer((request, response) => {
    requests.push(`${request.method} ${request.url}`);
    if (request.url === "/never") {
      return;
    }
    response.statusCode = request.url === "/fail" ? 500 : request.method === "POST" ? 201 : 200;
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ orderId: "order-123", status: "paid" }));
  });
  baseUrl = await listen(api);
});

afterEach(async () => {
  await close(api);
  await rm(directory, { recursive: true, force: true });
});

function start(args: string[], env = process.env) {
  const child = spawn("bun", [cli, "test", ...args], { cwd: directory, stdio: ["ignore", "pipe", "pipe"], env });
  const output = { stdout: "", stderr: "" };
  child.stdout.on("data", (chunk) => (output.stdout += chunk));
  child.stderr.on("data", (chunk) => (output.stderr += chunk));
  const finished = new Promise<{ status: number | null; stdout: string; stderr: string }>((done) =>
    child.on("close", (status) => done({ status, ...output })),
  );
  return { child, finished };
}

function run(...args: string[]) {
  return start(args).finished;
}

function runOutsideCi(...args: string[]) {
  const { CI: _ci, ...env } = process.env;
  return start(args, env).finished;
}

async function writeSuite(path: string, tests: object[]) {
  await mkdir(join(directory, path, ".."), { recursive: true });
  await writeFile(join(directory, path), JSON.stringify(tests));
}

describe("sdksmith test", () => {
  it("runs the document's cases, and reports what they cover", async () => {
    const { status, stdout, stderr } = await run("--input", links, "--base-url", baseUrl, "--coverage-report");

    expect([status, stderr]).toEqual([0, ""]);
    expect(requests).toEqual(["POST /orders", "GET /orders/order-123"]);
    expect(stdout).toContain("2 passed of 2");
    expect(stdout).toContain("2 of 2 operations covered");
  });

  it("runs suites without a document, and exits 1 when a case fails", async () => {
    await writeSuite("test/deep/a.spectest.json", [{ name: "good", endpoint: "/" }]);
    await writeSuite("test/b.spectest.yaml", [{ name: "bad", endpoint: "/fail" }]);
    await writeSuite("test/other.json", [{ name: "not a suite", endpoint: "/other" }]);
    const { status, stdout } = await run("--base-url", baseUrl);

    expect(status).toBe(1);
    expect(stdout).toContain("expected status 2XX, got 500");
    expect(stdout).toContain("1 passed, 1 failed of 2");
    expect(requests.sort()).toEqual(["GET /", "GET /fail"]);
  });

  it("refuses a suite whose setup it would otherwise ignore", async () => {
    await mkdir(join(directory, "test"));
    const suite = { setUp: [{ name: "seed", endpoint: "/seed" }], tests: [{ name: "a", endpoint: "/a" }] };
    await writeFile(join(directory, "test/a.spectest.json"), JSON.stringify(suite));
    const { status, stderr } = await run("--base-url", baseUrl);

    expect([status, stderr, requests]).toEqual([1, expect.stringContaining('must be "setup" and a list'), []]);
  });

  it("compares stored data only when no flag leaves cases out", async () => {
    await writeSuite("project/test/a.spectest.json", [
      { name: "a", endpoint: "/a" },
      { name: "b", endpoint: "/b" },
    ]);
    const main = { type: "sqlite", schemaPath: "schema.sql", beforePath: "before.yaml", afterPath: "after.yaml" };
    const test = { baseUrl: await freeUrl(), startCmd: `node ${fixtureServer}`, testDir: "test", storage: { main } };
    await writeFile(join(directory, "project/sdksmith.config.json"), JSON.stringify({ test }));
    await writeFile(join(directory, "project/schema.sql"), "CREATE TABLE t (id INTEGER PRIMARY KEY);");
    await writeFile(join(directory, "project/before.yaml"), "t: [{ id: 1 }]");
    const config = ["--config", "project/sdksmith.config.json"];

    const partial = await run(...config, "--filter", ".");
    expect([partial.status, partial.stderr]).toEqual([0, expect.stringContaining("main is not compared")]);
    const subfolder = await runOutsideCi(...config, "--test-dir", "project");
    expect(subfolder.stderr).toContain("main is not compared");
    const full = await runOutsideCi(...config, "--test-dir", "project/test");
    expect([full.status, full.stderr]).toEqual([0, expect.stringContaining("Recorded project/after.yaml")]);
    await writeFile(join(directory, "project/before.yaml"), "t: [{ id: 2 }]");
    const changed = await run(...config);
    expect([changed.status, changed.stderr]).toEqual([1, expect.stringContaining("t: missing { id: 1 }")]);
  });

  it("runs only the suite it is given, by path or by name", async () => {
    await writeSuite("test/deep/a.spectest.json", [{ name: "a", endpoint: "/a" }]);
    await writeSuite("test/b.spectest.json", [{ name: "b", endpoint: "/b" }]);
    await run("test/b.spectest.json", "--base-url", baseUrl, "--input", links);
    await run("a.spectest.json", "--base-url", baseUrl);

    expect(requests).toEqual(["GET /b", "GET /a"]);
    const missing = await run("c.spectest.json", "--base-url", baseUrl);
    expect([missing.status, missing.stderr]).toEqual([1, 'No suite file "c.spectest.json" here or in test.\n']);
  });

  it("lists cases, their prerequisites and what was left out, without a request", async () => {
    const { status, stdout } = await run("--input", links, "--base-url", baseUrl, "--list", "--operation", "getOrder");

    expect(status).toBe(0);
    expect(
      stdout
        .split("\n")
        .slice(0, 2)
        .map((line) => line.replace(/ {2,}/g, " | ")),
    ).toEqual([
      "createOrder | POST | /orders | main | run, for getOrder",
      "getOrder | GET | /orders/{orderId} | main | run",
    ]);
    expect(requests).toEqual([]);
  });

  it("writes a suite that runs by itself, and does not replace it", async () => {
    const written = await run("--input", links, "--write-suites", "test");
    expect(written).toEqual({ status: 0, stdout: "test/links-fixture.spectest.yaml\n", stderr: "" });
    expect(requests).toEqual([]);

    const { status } = await run("--base-url", baseUrl);
    expect([status, requests]).toEqual([0, ["POST /orders", "GET /orders/order-123"]]);
    const again = await run("--input", links, "--write-suites", "test");
    expect([again.status, again.stderr]).toEqual([1, expect.stringContaining("already exists")]);
  });

  it("writes schemas with the components they refer to, and no credentials", async () => {
    const node = {
      type: "object",
      required: ["id"],
      properties: { id: { type: "string" }, child: { $ref: "#/components/schemas/Node" } },
    };
    const content = { "application/json": { schema: { $ref: "#/components/schemas/Node" } } };
    const paths = {
      "/": {
        get: { operationId: "root", security: [{ key: [] }], responses: { "200": { description: "OK", content } } },
      },
    };
    const components = { schemas: { Node: node }, securitySchemes: { key: { type: "http", scheme: "bearer" } } };
    const document = { openapi: "3.1.0", info: { title: "Tree", version: "1" }, components, paths };
    await writeFile(join(directory, "api.json"), JSON.stringify(document));
    await writeFile(
      join(directory, "sdksmith.config.mjs"),
      'export default { test: { auth: { key: () => ({ headers: { authorization: "Bearer hunter2" } }) } } };',
    );

    expect((await run("--input", "api.json", "--write-suites", "test")).status).toBe(0);
    const [file] = await readdir(join(directory, "test"));
    expect(await readFile(join(directory, "test", file!), "utf8")).not.toContain("hunter2");
    const { status, stdout } = await run("--base-url", baseUrl);
    expect(status).toBe(1);
    expect(stdout).toContain("body: must have required property 'id'");
  });

  it("reads its config, relative to the config file, with flags over it", async () => {
    await writeSuite("project/checks/a.spectest.json", [
      { name: "a", endpoint: "/a", tags: ["quick"] },
      { name: "b", endpoint: "/b" },
    ]);
    const test = {
      baseUrl: "http://127.0.0.1:1",
      testDir: "checks",
      tags: ["none"],
      coverageReportFile: "out/coverage.txt",
    };
    await writeFile(
      join(directory, "project/sdksmith.config.json"),
      JSON.stringify({ input: links, test: { ...test, generateCases: false } }),
    );
    const { status, stderr } = await run(
      "--config",
      "project/sdksmith.config.json",
      "--base-url",
      baseUrl,
      "--tag",
      "quick",
    );

    expect([status, stderr, requests]).toEqual([0, "", ["GET /a"]]);
    expect(await readFile(join(directory, "project/out/coverage.txt"), "utf8")).toContain("0 of 2 operations covered");
  });

  it("starts the server, and stops it when done", async () => {
    await writeSuite("test/a.spectest.json", [
      {
        name: "sign up",
        endpoint: "/signup",
        captureFromLogs: { pattern: "token=(\\S+)", into: "token" },
      },
      {
        name: "verify",
        endpoint: "/verify/{token}",
        dependsOn: ["sign up"],
        links: [{ from: "sign up", value: "$state.token", in: "path", name: "token" }],
      },
    ]);
    const url = await freeUrl();
    const { status, stdout, stderr } = await run("--base-url", url, "--start-cmd", `node ${fixtureServer} slow`);

    expect([status, stdout]).toEqual([0, expect.stringContaining("2 passed of 2")]);
    expect(stderr).toBe(`Starting: node ${fixtureServer} slow\n`);
    await expect(fetch(url)).rejects.toThrow();
  });

  it("tears down and exits 130 when interrupted", async () => {
    await writeSuite("test/a.spectest.json", [
      { name: "never", endpoint: "/never" },
      { name: "down", endpoint: "/down", phase: "teardown" },
    ]);
    const { child, finished } = start(["--base-url", baseUrl]);
    while (requests.length === 0) {
      await Bun.sleep(20);
    }
    child.kill("SIGINT");
    const { status, stdout } = await finished;

    expect(status).toBe(130);
    expect(requests).toEqual(["GET /never", "GET /down"]);
    expect(stdout).toContain("1 passed, 1 cancelled of 2");
  });

  it("stops before any request with --fail-on-warning, when a case lacks what it needs", async () => {
    const input = resolve("test/testing-fixtures/edge-cases.yaml");
    const { status, stderr } = await run("--input", input, "--base-url", baseUrl, "--fail-on-warning");

    expect([status, requests]).toEqual([1, []]);
    expect(stderr).toContain("warning testing.skipped noUsableStatus no usable response status");
  });

  it("explains what it cannot do", async () => {
    const failures: [args: string[], message: string][] = [
      [[], "There is nothing to test: no suites in test, and no cases from an OpenAPI document."],
      [["--input", links], "Nothing to test: set baseUrl, or pass fetch."],
      [["--input", links, "--filter", "nothing"], "None of the 2 cases match."],
      [["--coverage-report"], "need an OpenAPI document"],
      [["--list", "--write-suites", "x", "--input", links], "Use either --list or --write-suites."],
      [["--rps", "fast"], "command line.rps must be a positive number."],
      [["--include-server"], "--include-server"],
      [["--input", links, "--test-dir", "typo"], "There is no folder typo to find suites in."],
      [["--input", links, "--base-url", baseUrl, "--build-cmd", "false"], "buildCmd only runs before startCmd"],
    ];
    const results = await Promise.all(failures.map(([args]) => run(...args)));

    for (const [index, { status, stderr }] of results.entries()) {
      expect([status, stderr]).toEqual([1, expect.stringContaining(failures[index]![1])]);
    }
    const help = await run("--help");
    expect([help.status, help.stdout]).toEqual([0, expect.stringContaining("Usage: sdksmith test [suite]")]);
  }, 20_000);
});
