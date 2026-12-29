import { afterAll, beforeAll, describe, expect, it, onTestFinished } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { HttpRecordingCassette, RecordingMode } from "../src/recordings/cassette.js";
import type { ServerOptions, TestServer } from "../src/testing/server.js";
import { close, freeUrl, listen } from "./ports.js";

const fixtures = resolve("test/testing-fixtures/servers");
const server = join(fixtures, "server.mjs");
const nodeFixture = join(fixtures, "outbound-node.mjs");
const bunFixture = join(fixtures, "outbound-bun.mjs");

// Compiled, as it is published: Node cannot load the preloads from their source.
let build: string;
let modules: {
  createServer: (options: ServerOptions) => TestServer;
  createCassette: (options: { file: string; mode: RecordingMode }) => HttpRecordingCassette;
};

beforeAll(async () => {
  build = await mkdtemp(resolve(".generated-build-"));
  const result = spawnSync("node_modules/.bin/tsc", ["-p", "tsconfig.json", "--outDir", join(build, "dist")]);
  if (result.status !== 0) {
    throw new Error(result.stdout.toString());
  }
  // The command reads its version from beside dist, as in the package.
  await copyFile("package.json", join(build, "package.json"));
  const compiled = (path: string) => import(join(build, "dist", path));
  const [testing, recordings] = await Promise.all([compiled("testing/server.js"), compiled("recordings/cassette.js")]);
  modules = {
    createServer: (options) => new testing.TestServer({ healthCheckInterval: 50, startupTimeout: 10_000, ...options }),
    createCassette: (options) => new recordings.HttpRecordingCassette(options),
  };
}, 60_000);

afterAll(async () => {
  await rm(build, { recursive: true, force: true });
});

/** Sets a variable that the servers inherit, for one test. */
function setVariable(name: string, value: string) {
  const previous = process.env[name];
  onTestFinished(() => {
    if (previous === undefined) {
      delete process.env[name];
    } else {
      process.env[name] = previous;
    }
  });
  process.env[name] = value;
}

async function isListening(url: string): Promise<boolean> {
  return fetch(url).then(
    () => true,
    () => false,
  );
}

describe("the server under test", () => {
  it("is waited for, collects its output by request, and is stopped with what it started", async () => {
    const baseUrl = await freeUrl();
    // The shell stands for a wrapper such as `npm run`, which outlives or predeceases the server.
    const started = modules.createServer({ baseUrl, startCmd: `sh -c "node '${server}' slow & wait"` });
    await started.start();
    await fetch(`${baseUrl}/hello`, { headers: { "x-request-id": "request-1" } });
    await Bun.sleep(100);

    expect(started.logsFor("request-1").map(({ message }) => message)).toEqual([
      "[request-1] GET /hello token=tok-hello",
    ]);
    await started.stop();
    expect(await isListening(baseUrl)).toBe(false);
  });

  it("fails at once when it exits, with its output", async () => {
    const crashed = modules.createServer({ baseUrl: await freeUrl(), startCmd: `node ${server} crash` });

    await expect(crashed.start()).rejects.toThrow(/exited with code 1 before it was ready[\s\S]*missing DATABASE_URL/);
  });

  it("fails when it is not ready in time, with the reason", async () => {
    const baseUrl = await freeUrl();
    const broken = modules.createServer({ baseUrl, startCmd: `node ${server} broken`, startupTimeout: 700 });

    await expect(broken.start()).rejects.toThrow("not ready within 700ms (it answered 500)");
    expect(await isListening(baseUrl)).toBe(false);
  });

  it("follows the policy for a server that is already running", async () => {
    const baseUrl = await freeUrl();
    const other = spawn("node", [server], { env: { ...process.env, PORT: new URL(baseUrl).port } });
    onTestFinished(() => void other.kill("SIGKILL"));
    while (!(await isListening(baseUrl))) {
      await Bun.sleep(25);
    }
    const start = async (options: Partial<ServerOptions>) => {
      const started = modules.createServer({ baseUrl, startCmd: `node ${server}`, ...options });
      await started.start();
      await started.stop();
    };

    await start({ runningServer: "reuse" });
    expect(await isListening(baseUrl)).toBe(true);
    await expect(start({ runningServer: "fail" })).rejects.toThrow("already running");
    await expect(start({ outboundThrottle: [{ match: "x", rps: 1 }] })).rejects.toThrow(
      "a server that sdksmith starts",
    );
    await start({ runningServer: "kill" });
    expect(await isListening(baseUrl)).toBe(false);
  });

  it("gets its storage from a runner under Node, too", async () => {
    const directory = await mkdtemp(join(tmpdir(), "sdksmith-node-"));
    onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const write = (name: string, contents: string) => writeFile(join(directory, name), contents);
    await write("schema.sql", "CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT, raw BLOB, big INTEGER);");
    await write("before.yaml", "t: [{ id: 1, name: ada, raw: \\x01, big: 9007199254740993 }]");
    const main = { type: "sqlite", schemaPath: "schema.sql", beforePath: "before.yaml", afterPath: "after.yaml" };
    const test = { baseUrl: await freeUrl(), startCmd: `node ${server}`, testDir: ".", storage: { main } };
    await write("sdksmith.config.json", JSON.stringify({ test }));
    await write("a.spectest.json", JSON.stringify([{ name: "a", endpoint: "/" }]));
    const { CI: _ci, ...env } = process.env;
    const args = [join(build, "dist/cli.js"), "test", "a.spectest.json"];
    // A suite named on the command line is not a full run.
    expect(spawnSync("node", args, { cwd: directory, env }).stderr.toString()).toContain("is not compared");
    const { status, stderr } = spawnSync("node", args.slice(0, 2), { cwd: directory, env });

    expect([status, stderr.toString()]).toEqual([0, expect.stringContaining("Recorded after.yaml")]);
    expect(await readFile(join(directory, "after.yaml"), "utf8")).toContain(
      '- { id: 1, name: ada, raw: \\x01, big: "9007199254740993" }',
    );
  }, 20_000);

  it("is not started when the build fails", async () => {
    const options = { baseUrl: await freeUrl(), startCmd: `node ${server}`, buildCmd: "node -e process.exit(3)" };

    await expect(modules.createServer(options).start()).rejects.toThrow("exited with code 3");
  });
});

describe("recording the server under test", () => {
  async function setUp() {
    const directory = await mkdtemp(join(tmpdir(), "sdksmith-server-"));
    onTestFinished(() => rm(directory, { recursive: true, force: true }));
    let count = 0;
    const upstream = http.createServer((_request, response) => response.end(`reply ${++count}`));
    setVariable("OUTBOUND_UPSTREAM", await listen(upstream));
    onTestFinished(() => close(upstream));
    const baseUrl = await freeUrl();
    setVariable("OUTBOUND_PORT", new URL(baseUrl).port);
    const file = join(directory, "cassette.json");
    let unrecorded: string[] = [];

    /** Starts the command, makes the requests one after the other, and saves. */
    const run = async (startCmd: string, mode: RecordingMode, requests: Record<string, string>[], route = "/") => {
      const cassette = modules.createCassette({ file, mode });
      await cassette.load();
      const started = modules.createServer({ baseUrl, startCmd, cassette });
      const replies: string[] = [];
      try {
        await started.start();
        for (const headers of requests) {
          replies.push(await (await fetch(baseUrl + route, { headers })).text());
        }
      } finally {
        await started.stop();
        unrecorded = started.unrecordedRequests;
      }
      await cassette.save();
      return replies;
    };
    return {
      baseUrl,
      run,
      unrecorded: () => unrecorded,
      stopUpstream: () => close(upstream),
      cassette: () => readFile(file, "utf8"),
    };
  }

  const servers: [name: string, startCmd: string, route: string][] = [
    ["a node:http server under Node", `node ${nodeFixture}`, "/"],
    ["the node:http client under Node", `node ${nodeFixture}`, "/http"],
    ["a node:http server under Bun", `bun ${nodeFixture}`, "/"],
    ["the fetch handler of Bun.serve", `bun ${bunFixture}`, "/"],
    ["the routes of Bun.serve", `bun run ${bunFixture}`, "/route"],
  ];
  for (const [name, startCmd, route] of servers) {
    it(`replays ${name} with the upstream off`, async () => {
      const { run, stopUpstream, cassette } = await setUp();
      const headers = { "x-spectest-case-id": "a" };
      setVariable("OUTBOUND_KEY", "key-while-recording");
      expect(await run(startCmd, "record", [headers, headers], route)).toEqual(["reply 1", "reply 2"]);
      const saved = await cassette();
      expect(saved).not.toContain("key-while-recording");
      const { entries } = JSON.parse(saved) as { entries: { test?: { caseId?: string } }[] };
      expect(entries.map((entry) => entry.test?.caseId)).toEqual(["a", "a"]);
      await stopUpstream();

      setVariable("OUTBOUND_KEY", "key-while-replaying");
      const off = { ...headers, "x-spectest-recording-mode": "off" };
      const [first, second, bypassed] = await run(startCmd, "replay", [headers, headers, off], route);
      expect([first, second]).toEqual(["reply 1", "reply 2"]);
      expect(bypassed).not.toContain("reply");
    }, 20_000);
  }

  it("reports calls through the node:http client under Bun, which cannot be recorded", async () => {
    const { run, unrecorded } = await setUp();
    await run(`bun ${nodeFixture}`, "record", [{ "x-spectest-recording-mode": "off" }], "/http");
    expect(unrecorded()).toEqual([]);
    await run(`bun ${nodeFixture}`, "record", [{}], "/http");
    expect(unrecorded()).toEqual([`GET ${process.env.OUTBOUND_UPSTREAM}`]);
  }, 20_000);

  it("fails the start of a server that never loads the preload", async () => {
    const { run } = await setUp();

    await expect(run(`env -u NODE_OPTIONS node ${nodeFixture}`, "record", [])).rejects.toThrow(
      "did not load the recording preload",
    );
  }, 20_000);

  for (const runtime of ["node", "bun"]) {
    it(`throttles the outbound requests of a server under ${runtime}`, async () => {
      const { baseUrl } = await setUp();
      const started = modules.createServer({
        baseUrl,
        startCmd: `${runtime} ${runtime === "bun" ? bunFixture : nodeFixture}`,
        outboundThrottle: [{ match: /127\.0\.0\.1/, rps: 5 }],
      });
      onTestFinished(() => started.stop());
      await started.start();
      const startedAt = Date.now();
      await Promise.all(Array.from({ length: 12 }, async () => (await fetch(baseUrl)).text()));
      expect(Date.now() - startedAt).toBeGreaterThanOrEqual(900);
    }, 20_000);
  }
});
