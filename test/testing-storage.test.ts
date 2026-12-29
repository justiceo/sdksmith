import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished } from "bun:test";
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type RunOptions, runTests, type StorageConfig, type TestCase } from "../src/testing/index.js";
import { close, freeUrl, listen } from "./ports.js";

const server = resolve("test/testing-fixtures/servers/storage.mjs");

const binary = Bun.which("redis-server");
const hasRedis = Boolean(process.env.TEST_REDIS_URL || binary);

let directory: string;
let redisUrl: string | undefined;
let redis: ChildProcess | undefined;

beforeAll(async () => {
  redisUrl = process.env.TEST_REDIS_URL;
  if (!redisUrl && binary) {
    const { port } = new URL(await freeUrl());
    redis = spawn(binary, ["--port", port, "--save", "", "--bind", "127.0.0.1"], { stdio: "ignore" });
    redisUrl = `redis://127.0.0.1:${port}`;
    await Bun.sleep(300);
  }
});

afterAll(() => {
  redis?.kill();
});

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "sdksmith-storage-"));
  const { CI } = process.env;
  delete process.env.CI;
  onTestFinished(async () => {
    if (CI !== undefined) {
      process.env.CI = CI;
    }
    await rm(directory, { recursive: true, force: true });
  });
});

async function file(name: string, contents: string): Promise<string> {
  const path = join(directory, name);
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, contents);
  return path;
}

/** The recorded rows, without the comment. */
async function recorded(name = "after.yaml"): Promise<string> {
  const text = await readFile(join(directory, name), "utf8");
  return text.slice(text.indexOf("\n\n") + 2);
}

type Work = Partial<Record<"sql" | "redis" | "mongodb" | "dynamodb", unknown[]>>;

/** A case for each entry, which has the server do the work. */
function cases(work: Record<string, Work>, options: Partial<TestCase> = {}): TestCase[] {
  return Object.entries(work).map(([name, body]) => ({
    name,
    endpoint: "/",
    request: { method: "POST", body },
    ...options,
  }));
}

async function run(storage: Record<string, StorageConfig>, tests: TestCase[], options: Partial<RunOptions> = {}) {
  const progress: string[] = [];
  const result = await runTests({
    baseUrl: await freeUrl(),
    startCmd: `bun ${server}`,
    serverHealthCheckInterval: 25,
    suites: [{ tests }],
    storage,
    reporter: { onProgress: (message) => progress.push(message) },
    ...options,
  });
  const failures = result.results.filter(({ status }) => status === "failed").map(({ response }) => response?.data);
  expect(failures).toEqual([]);
  return { ...result, progress, problems: result.diagnostics.map(({ message }) => message).join("\n") };
}

const schema = `
CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE orders (
  id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), item TEXT, status TEXT, expires_at TEXT, data TEXT
);`;

/** An SQLite storage with two tables, and optionally rows to start from. */
async function sqlite(before?: string, options: Partial<StorageConfig> = {}): Promise<StorageConfig> {
  return {
    type: "sqlite",
    schemaPath: await file("schema.sql", schema),
    ...(before !== undefined && { beforePath: await file("before.yaml", before) }),
    afterPath: join(directory, "after.yaml"),
    ...options,
  };
}

function signUp(email: string): Work {
  return { sql: [`INSERT INTO users (email) VALUES ('${email}')`] };
}

function order(email: string, item: string, status = "paid"): Work {
  return {
    sql: [
      `INSERT INTO orders SELECT '$uuid:o', id, '${item}', '${status}', '$iso+3600', '{"ref":"order/$uuid:o"}' FROM users WHERE email = '${email}'`,
    ],
  };
}

describe("stored data", () => {
  it("starts from the rows given, and is recorded with placeholders", async () => {
    const main = await sqlite("users:\n  - { id: 1, email: ada@x.test, created_at: <now-1d> }\n");
    const { passed, progress } = await run({ main }, [
      ...cases({ up: signUp("bob@x.test") }),
      ...cases({ a: order("ada@x.test", "tea"), b: order("bob@x.test", "tea") }, { dependsOn: ["up"] }),
    ]);

    expect(passed).toBe(true);
    expect(progress.at(-1)).toContain("Check it for existing bugs, then commit it.");
    expect(await recorded()).toBe(`orders:
  - { id: orders#1, user_id: users#1, item: tea, status: paid, expires_at: <now+1h>, data: { ref: order/orders#1 } }
  - { id: orders#2, user_id: 1, item: tea, status: paid, expires_at: <now+1h>, data: { ref: order/orders#2 } }

users:
  - { id: 1, email: ada@x.test, created_at: <now-1d> }
  - { id: users#1, email: bob@x.test, created_at: <now> }
`);
  });

  it("is the same in every run, whatever the order of requests that arrive together", async () => {
    const main = await sqlite();
    const emails = ["a", "b", "c", "d"].map((name) => `${name}@x.test`);
    const tests = [
      ...cases(Object.fromEntries(emails.map((email) => [email, signUp(email)]))),
      // Orders that only their users tell apart, and two that nothing does.
      ...cases(Object.fromEntries(emails.map((email) => [`order ${email}`, order(email, "tea")])), {
        dependsOn: emails,
      }),
      ...cases({ twin: order("a@x.test", "tea") }, { dependsOn: emails }),
    ];
    await run({ main }, tests);
    const first = await recorded();
    for (let round = 0; round < 4; round++) {
      const { passed, problems } = await run({ main }, tests);
      expect([passed, problems]).toEqual([true, ""]);
    }
    await rm(join(directory, "after.yaml"));
    await run({ main }, tests);
    expect(await recorded()).toBe(first);
  });

  it("fails a run that ends differently, and says how", async () => {
    const main = await sqlite("users:\n  - { id: 1, email: ada@x.test, created_at: <now> }\n");
    const tests = (status: string, last: Work) =>
      cases({ tea: order("ada@x.test", "tea"), milk: order("ada@x.test", "milk", status), last });
    await run({ main }, tests("paid", signUp("bob@x.test")));
    const { passed, problems } = await run({ main }, tests("pending", signUp("cy@x.test")));

    expect(passed).toBe(false);
    expect(problems).toContain("main: the data after the run is not what");
    expect(problems).toContain("    status: expected paid, got pending");
    expect(problems).toContain("    email: expected bob@x.test, got cy@x.test");
    // The row that did not change is not mentioned.
    expect(problems).not.toContain("item: tea");
    expect(problems).toContain("add --trace-storage");
  });

  it("fails when a new row refers to the wrong one", async () => {
    const main = await sqlite();
    const setup = cases({ a: signUp("a@x.test"), b: signUp("b@x.test") }, { phase: "setup" });
    await run({ main }, [...setup, ...cases({ order: order("a@x.test", "tea") })]);
    const { problems } = await run({ main }, [...setup, ...cases({ order: order("b@x.test", "tea") })]);

    expect(problems).toMatch(/user_id: expected users#1, got users#2/);
  });

  it("reports rows that are missing, unexpected or deleted, and the case behind each", async () => {
    const main = await sqlite(
      "users:\n  - { id: 1, email: ada@x.test, created_at: <now> }\n  - { id: 2, email: bob@x.test }\n",
    );
    await run({ main }, cases({ nothing: {} }));
    const { problems } = await run(
      { main },
      cases({
        erase: { sql: ["DELETE FROM users WHERE id = 2"] },
        join: { sql: ["INSERT INTO orders (id, user_id) VALUES ('new', 1)"] },
        rename: { sql: ["UPDATE users SET email = 'eve@x.test' WHERE id = 1"] },
      }),
      { traceStorage: true },
    );

    expect(problems).toContain("users: missing { id: 2, email: bob@x.test, created_at: <now> } (deleted by erase)");
    expect(problems).toContain("orders: unexpected { id: new, user_id: 1 } (by join)");
    expect(problems).toMatch(/users: \{ id: 1.*\(by rename\)\n {4}email: expected ada@x.test, got eve@x.test/);
  });

  it("is neither compared nor recorded when only some cases ran, or one failed", async () => {
    const main = await sqlite();
    const tests = cases({ a: signUp("a@x.test"), b: signUp("b@x.test") });
    const partial = await run({ main }, tests, { filter: "^a$" });
    expect([partial.passed, partial.progress.at(-1)]).toEqual([
      true,
      expect.stringContaining("only some of the cases"),
    ]);
    const failing = { ...tests[1]!, response: { status: 418 } };
    const options = { baseUrl: await freeUrl(), startCmd: `bun ${server}`, storage: { main } };
    expect((await runTests({ ...options, suites: [{ tests: [tests[0]!, failing] }] })).passed).toBe(false);
    expect(existsSync(main.afterPath!)).toBe(false);

    await run({ main }, tests);
    expect((await run({ main }, tests, { filter: "^a$" })).passed).toBe(true);
  });

  it("is not recorded in CI", async () => {
    process.env.CI = "true";
    const { passed, problems } = await run({ main: await sqlite() }, cases({ a: signUp("a@x.test") }));

    expect([passed, problems]).toEqual([false, expect.stringContaining("does not exist, and is not recorded in CI")]);
  });

  it("hides ignored columns and tables, and what the file says could be anything", async () => {
    const withSecret = (email: string): Work => ({
      sql: [
        `INSERT INTO users (email) VALUES ('${email}')`,
        `INSERT INTO orders (id, user_id, item, data) VALUES ('${email}', last_insert_rowid(), '$random', '$random')`,
      ],
    });
    const hiding = await sqlite(undefined, { ignore: ["orders.item", "*.data"] });
    await run({ main: hiding }, cases({ a: withSecret("a") }));
    expect(await recorded()).toContain("- { id: a, user_id: users#1, item: <any>, data: <any> }");
    expect((await run({ main: hiding }, cases({ a: withSecret("a") }))).passed).toBe(true);

    const { ignore: _ignore, ...plain } = hiding;
    expect((await run({ main: plain }, cases({ a: withSecret("a") }))).passed).toBe(true);
    const empty = cases({
      a: { sql: ["INSERT INTO users (email) VALUES ('a')", "INSERT INTO orders (id, user_id) VALUES ('a', 1)"] },
    });
    expect((await run({ main: plain }, empty)).problems).toContain("item: expected <any>, got null");

    await rm(join(directory, "after.yaml"));
    await run({ main: { ...plain, ignore: ["orders"] } }, cases({ a: withSecret("a") }));
    expect(await recorded()).not.toContain("orders");
  });

  it("keeps text that only looks like a placeholder", async () => {
    const main = await sqlite("users:\n  - { id: 1, email: 'users\\#7' }\n  - { id: 2, email: \\<now> }\n");
    const tests = cases({ a: signUp("orders#3") });
    await run({ main }, tests);

    expect(await recorded()).toContain("email: users\\#7");
    expect(await recorded()).toContain("email: \\<now>");
    expect(await recorded()).toContain("email: orders\\#3");
    expect((await run({ main }, tests)).passed).toBe(true);
    expect((await run({ main }, cases({ a: signUp("orders#4") }))).passed).toBe(false);
  });
});

describe("the steps", () => {
  it("keep the results of the cases when the data cannot be read, and a password out of messages", async () => {
    let path = "";
    const main = await sqlite(undefined, {
      init: ({ url }) => {
        path = url.slice("file:".length);
      },
    });
    const tests = cases({ a: {} }, { postTest: () => writeFile(path, "not a database, but long enough to be read") });
    const { passed, summary, problems } = await run({ main }, tests);
    expect([passed, summary.passed, problems]).toEqual([false, 1, expect.stringContaining("main: ")]);
    const wrong: StorageConfig = { type: "postgres", url: "user:hunter2@db" };
    await expect(run({ main: wrong }, cases({ a: {} }))).rejects.toThrow("Storage main: url is not the URL");
  });

  it("can be extended and replaced", async () => {
    const seen: unknown[] = [];
    const main = await sqlite(undefined, {
      env: "DATABASE_URL",
      init: async ({ url, env, runDefault }) => {
        await runDefault();
        seen.push(url === env.DATABASE_URL);
        const { Database } = await import("bun:sqlite");
        new Database(url.slice("file:".length)).run("INSERT INTO users (id, email) VALUES (5, 'extra')");
      },
      verify: async ({ tables, isFullRun, results, runDefault }) => {
        await runDefault();
        seen.push(
          isFullRun,
          results.length,
          tables.users!.map(({ email }) => email),
        );
        throw new Error("one user has no name");
      },
    });
    const { passed, problems } = await run({ main }, cases({ a: signUp("a") }));

    expect(seen).toEqual([true, true, 1, ["extra", "a"]]);
    expect([passed, problems]).toEqual([false, "main: one user has no name"]);
    expect(existsSync(main.afterPath!)).toBe(true);
  });

  it("read a folder of migrations in order, without those that undo them", async () => {
    await file("migrations/10_index.sql", "CREATE INDEX by_name ON users (name);");
    await file(
      "migrations/2_name/migration.sql",
      "ALTER TABLE users ADD COLUMN name TEXT;\n-- migrate:down\nDROP TABLE users;",
    );
    await file("migrations/1_users.up.sql", "CREATE TABLE users (id INTEGER PRIMARY KEY);");
    await file("migrations/1_users.down.sql", "DROP TABLE users;");
    const main = await sqlite("users: [{ name: ada }]", { schemaPath: join(directory, "migrations") });
    await run({ main }, cases({ nothing: {} }));

    expect(await recorded()).toBe("users:\n  - { id: users#1, name: ada }\n");
  });

  it("fail the run before any request when something is wrong with them", async () => {
    const attempts: [before: string | undefined, options: Partial<StorageConfig>, message: string][] = [
      ["people: [{ id: 1 }]", {}, "there is no table people. The tables are: orders, users."],
      ["users: [{ id: 1, email: a }, { id: 1, email: b }]", {}, "users, row 2: UNIQUE constraint failed"],
      ["orders: [{ id: a, user_id: 9 }]", {}, "refers to a row of users that is not there"],
      ["users: [{ id: 1, email: <any> }]", {}, "<any> has no value to start from"],
      ["orders: [{ id: a, user_id: <now> }]", {}, "user_id is a number: write <now s> or <now ms>"],
      ["users: ada", {}, "users must be a list of rows"],
      [undefined, { beforePath: "missing.yaml" }, "Cannot read missing.yaml"],
      [undefined, { schemaPath: "missing.sql" }, "missing.sql"],
      [
        undefined,
        {
          env: () => {
            throw new Error("no variables");
          },
        },
        "no variables",
      ],
      [undefined, { schemaPath: undefined, beforePath: undefined, init: () => Promise.reject(new Error("no")) }, "no"],
    ];
    // A folder of its own for temporary databases, to see whether any is left there.
    const temporary = await mkdtemp(join(directory, "temporary-"));
    const { TMPDIR } = process.env;
    process.env.TMPDIR = temporary;
    onTestFinished(() => {
      if (TMPDIR === undefined) {
        delete process.env.TMPDIR;
      } else {
        process.env.TMPDIR = TMPDIR;
      }
    });
    for (const [before, options, message] of attempts) {
      const main = await sqlite(before, options);
      await expect(run({ main }, cases({ a: {} }))).rejects.toThrow(message);
    }
    const [one, two] = [await sqlite(), await sqlite()];
    await expect(run({ one, two }, cases({ a: {} }))).rejects.toThrow("sets DATABASE_URL, as one does");
    expect(await readdir(temporary)).toEqual([]);
  });

  it("need a server that the run starts, and the options of their type", async () => {
    const storage = { main: await sqlite() };
    const suites = [{ tests: cases({ a: {} }) }];
    const refused: [Partial<RunOptions>, string][] = [
      [{ storage, fetch: () => new Response() }, "storage is for a server that sdksmith starts"],
      [{ storage: { main: { type: "postgres" } } }, "options.storage.main needs url for postgres"],
      [{ storage: { main: { type: "sqlite", url: "x" } } }, "options.storage.main.url is not for sqlite"],
      [{ storage: { main: { type: "oracle" as "sqlite" } } }, "options.storage.main.type must be"],
    ];
    for (const [options, message] of refused) {
      await expect(runTests({ suites, baseUrl: "http://localhost:1", ...options })).rejects.toThrow(message);
    }
  });
});

describe("several storages", () => {
  it.skipIf(!hasRedis)("share IDs, even in the keys of a cache", async () => {
    const cache: StorageConfig = {
      type: "redis",
      url: redisUrl,
      beforePath: await file(
        "cache.before.yaml",
        "string:\n  - { key: session:users#1, value: { role: admin }, expires: <now+7d> }\n",
      ),
      afterPath: join(directory, "cache.after.yaml"),
    };
    const main = await sqlite("users:\n  - { id: users#1, email: ada@x.test }\n");
    const tests = cases({
      sign: signUp("bob@x.test"),
      order: {
        sql: ["INSERT INTO orders (id, user_id) VALUES ('$uuid:o', 1)"],
        redis: [
          ["SET", "order:$uuid:o", '{"userId":1,"at":"$iso"}', "EX", "900"],
          ["HSET", "cart:1", "tea", "2"],
          ["SADD", "open", "$uuid:o", "none"],
          ["ZADD", "board", "10", "user:1", "+inf", "top"],
          ["RPUSH", "queue", "b", "a"],
          ["XADD", "events", "*", "order", "$uuid:o"],
        ],
      },
    });
    await run({ main, cache }, tests);

    expect(await recorded("cache.after.yaml")).toBe(`string:
  - { key: order:orders#1, value: { userId: users#1, at: <now> }, expires: <now+15m> }
  - { key: session:users#1, value: { role: admin }, expires: <now+7d> }

hash:
  - { key: cart:1, value: { tea: "2" } }

list:
  - { key: queue, value: [b, a] }

set:
  - { key: open, value: [none, orders#1] }

zset:
  - { key: board, value: { user:users#1: 10, top: inf } }

stream:
  - { key: events, value: [{ order: orders#1 }] }
`);
    const again = await run({ main, cache }, tests);
    expect([again.passed, again.problems]).toEqual([true, ""]);
    const other = [...tests, ...cases({ late: { redis: [["SET", "late", "1"]] } }, { dependsOn: ["order"] })];
    const { problems } = await run({ main, cache }, other, { traceStorage: true });
    expect(problems).toContain('string: unexpected { key: late, value: "1" } (by late)');
    expect(problems.match(/\(by/g)).toHaveLength(1);
    // Nothing is left behind, so the first one is free again, unless the URL names it.
    const taken: string[] = [];
    const verify: StorageConfig["verify"] = ({ url }) => void taken.push(new URL(url).pathname);
    for (const path of ["", "", "/1"]) {
      await run({ cache: { type: "redis", url: redisUrl + path, verify } }, cases({ a: {} }));
    }
    expect(taken).toEqual(["/1", "/1", "/2"]);
  });
});

/** Runs the same check on a database that has to be there: set the variable to its URL. */
function onDatabase(variable: string, name: string, check: (url: string) => Promise<void>) {
  it.skipIf(!process.env[variable])(name, () => check(process.env[variable]!), 30_000);
}

describe("each type of storage", () => {
  it("puts D1 where wrangler dev looks for it", async () => {
    let files: string[] = [];
    const database: StorageConfig = {
      ...(await sqlite("users: [{ email: ada }]")),
      type: "d1",
      databaseId: "11111111-2222-3333-4444-555555555555",
      verify: async ({ env, runDefault }) => {
        files = await readdir(join(env.D1_PERSIST_TO!, "v3/d1/miniflare-D1DatabaseObject"));
        await runDefault();
      },
    };
    await run({ database }, cases({ a: {} }));

    // The name that Wrangler 4.177 gave the database with this ID.
    expect(files).toEqual(["f023adf8de81e80d62670e09f086149af129cccda34c51f26517069258c53e8c.sqlite"]);
    expect(await recorded()).toContain("users#1, email: ada");
  });

  onDatabase("TEST_POSTGRES_URL", "loads and compares PostgreSQL", async (url) => {
    const schemaPath = await file(
      "pg.sql",
      `\\restrict abc
      SELECT pg_catalog.set_config('search_path', '', false);
      CREATE SCHEMA auth;
      CREATE TYPE public.status AS ENUM ('paid', 'open');
      CREATE TABLE public.users (id serial PRIMARY KEY, email text NOT NULL, best_order uuid, created_at timestamptz DEFAULT now(),
        upper_email text GENERATED ALWAYS AS (upper(email)) STORED);
      CREATE TABLE public.orders (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id int NOT NULL REFERENCES public.users(id),
        status public.status, total numeric(10,2), big bigint, tags text[], data jsonb, raw bytea, day date, at timestamp);
      ALTER TABLE public.users ADD CONSTRAINT best FOREIGN KEY (best_order) REFERENCES public.orders(id);
      CREATE TABLE auth.tokens (token text PRIMARY KEY, user_id int REFERENCES public.users(id), expires timestamptz);`,
    );
    const beforePath = await file(
      "before.yaml",
      `users:
  - { id: 1, email: ada@x.test, best_order: orders#1, created_at: 2026-01-02T03:04:05Z }
orders:
  - { id: orders#1, user_id: 1, status: paid, total: "10.50", big: 9007199254740993, tags: [a, b], data: { n: [1, null] }, raw: \\x0102, day: <today>, at: <now-7d> }
`,
    );
    const main: StorageConfig = {
      type: "postgres",
      url,
      schemaPath,
      beforePath,
      afterPath: join(directory, "after.yaml"),
    };
    const tests = cases({
      a: {
        sql: [
          "WITH u AS (INSERT INTO users (email) VALUES ('bob@x.test') RETURNING id) INSERT INTO orders (user_id, status, day, at) SELECT id, 'open', now(), now() + interval '30 minutes' FROM u",
          "INSERT INTO auth.tokens SELECT encode(sha256(random()::text::bytea), 'hex'), id, now() + interval '30 days' FROM users WHERE email = 'bob@x.test'",
        ],
      },
    });
    await run({ main }, tests);

    expect(await recorded()).toBe(`auth.tokens:
  - { token: auth.tokens#1, user_id: users#1, expires: <now+30d> }

orders:
  - { id: orders#1, user_id: 1, status: paid, total: "10.50", big: "9007199254740993", tags: [a, b], data: { n: [1, null] }, raw: \\x0102, day: <today>, at: <now-7d> }
  - { id: orders#2, user_id: users#1, status: open, day: <today>, at: <now+30m> }

users:
  - { id: 1, email: ada@x.test, best_order: orders#1, created_at: 2026-01-02T03:04:05+00:00 }
  - { id: users#1, email: bob@x.test, created_at: <now> }
`);
    // What was recorded can be the start of another project's tests.
    const again = await run({ main }, tests);
    expect([again.passed, again.problems]).toEqual([true, ""]);
    await expect(
      run({ main: { ...main, beforePath: await file("bad.yaml", "orders: [{ user_id: 9 }]") } }, tests),
    ).rejects.toThrow('violates foreign key constraint "orders_user_id_fkey"');
  });

  onDatabase("TEST_MYSQL_URL", "loads and compares MySQL", async (url) => {
    const schemaPath = await file(
      "my.sql",
      `CREATE TABLE users (id int AUTO_INCREMENT PRIMARY KEY, email varchar(99), created_at timestamp DEFAULT CURRENT_TIMESTAMP, vip boolean);
      CREATE TABLE orders (id char(36) PRIMARY KEY, user_id int NOT NULL, total decimal(10,2), at datetime(3), raw varbinary(9),
        FOREIGN KEY (user_id) REFERENCES users(id));`,
    );
    const beforePath = await file(
      "before.yaml",
      "orders:\n  - { id: orders#1, user_id: 7, total: 10.50, at: <now+2h>, raw: \\x0102 }\nusers:\n  - { id: 7, email: ada@x.test, created_at: 2026-01-02 03:04:05, vip: true }\n",
    );
    const main: StorageConfig = {
      type: "mysql",
      url,
      schemaPath,
      beforePath,
      afterPath: join(directory, "after.yaml"),
    };
    const tests = cases({
      a: {
        sql: [
          "INSERT INTO users (email) VALUES ('bob@x.test')",
          "INSERT INTO orders (id, user_id) SELECT '$uuid:o', id FROM users WHERE email = 'bob@x.test'",
        ],
      },
    });
    await run({ main }, tests);

    expect(await recorded()).toBe(`orders:
  - { id: orders#1, user_id: 7, total: "10.50", at: <now+2h>, raw: \\x0102 }
  - { id: orders#2, user_id: users#1 }

users:
  - { id: 7, email: ada@x.test, created_at: 2026-01-02 03:04:05, vip: 1 }
  - { id: users#1, email: bob@x.test, created_at: <now> }
`);
    const again = await run({ main }, tests);
    expect([again.passed, again.problems]).toEqual([true, ""]);
    await expect(
      run({ main: { ...main, beforePath: await file("bad.yaml", "orders: [{ id: a, user_id: 9 }]") } }, tests),
    ).rejects.toThrow("orders.user_id is 9, but no row of users has that id");
  });

  onDatabase("TEST_MONGODB_URL", "loads and compares MongoDB", async (url) => {
    const beforePath = await file(
      "before.yaml",
      "users:\n  - { _id: users#1, email: ada@x.test, at: <now>, born: { $date: 2000-01-02T00:00:00Z }, tags: [a] }\n",
    );
    const main: StorageConfig = { type: "mongodb", url, beforePath, afterPath: join(directory, "after.yaml") };
    const tests = cases({
      a: { mongodb: [{ collection: "orders", document: { item: "tea", at: { $date: "$iso-3600" }, none: null } }] },
    });
    await run({ main }, tests);

    expect(await recorded()).toBe(`orders:
  - { _id: orders#1, item: tea, at: <now-1h>, none: null }

users:
  - { _id: users#1, email: ada@x.test, at: <now>, born: { $date: 2000-01-02T00:00:00Z }, tags: [a] }
`);
    const again = await run({ main }, tests);
    expect([again.passed, again.problems]).toEqual([true, ""]);
  });

  it("refuses a DynamoDB whose tables are everyone's, and leaves them", async () => {
    const actions: string[] = [];
    // Answers as DynamoDB Local does with -sharedDb: tables do not depend on the access key.
    const names = new Set<string>();
    const shared = http.createServer(async (request, response) => {
      let text = "";
      for await (const chunk of request) {
        text += chunk;
      }
      const action = String(request.headers["x-amz-target"]).split(".")[1]!;
      const { TableName: name } = JSON.parse(text);
      actions.push(action);
      if (action === "CreateTable") {
        names.add(name);
      } else if (action === "DeleteTable") {
        names.delete(name);
      }
      response.end(JSON.stringify({ TableNames: [...names] }));
    });
    const url = await listen(shared);
    onTestFinished(() => close(shared));

    await expect(run({ main: { type: "dynamodb", url } }, cases({ a: {} }))).rejects.toThrow("without -sharedDb");
    expect(actions).toEqual(["CreateTable", "ListTables", "DeleteTable"]);
  });

  onDatabase("TEST_DYNAMODB_URL", "loads and compares DynamoDB", async (url) => {
    const schemaPath = await file(
      "tables.json",
      JSON.stringify({
        TableName: "app",
        KeySchema: [
          { AttributeName: "pk", KeyType: "HASH" },
          { AttributeName: "sk", KeyType: "RANGE" },
        ],
        AttributeDefinitions: [
          { AttributeName: "pk", AttributeType: "S" },
          { AttributeName: "sk", AttributeType: "S" },
        ],
      }),
    );
    const beforePath = await file(
      "before.yaml",
      "app:\n  - { pk: USER#1, sk: PROFILE, age: 36, tags: { SS: [b, a] }, on: true, ttl: <now+30d s>, at: <now>, big: { N: 12345678901234567890 } }\n",
    );
    const main: StorageConfig = {
      type: "dynamodb",
      url,
      schemaPath,
      beforePath,
      afterPath: join(directory, "after.yaml"),
    };
    const put = (item: object) => ({ action: "PutItem", input: { TableName: "app", Item: item } });
    const tests = cases({
      a: {
        dynamodb: [
          put({ pk: { S: "USER#1" }, sk: { S: "ORDER#$uuid:o" }, id: { S: "$uuid:o" }, gone: { NULL: true } }),
          put({ pk: { S: "ORDER#$uuid:o" }, sk: { S: "$iso" }, lines: { L: [{ M: { n: { N: "2" } } }] } }),
        ],
      },
    });
    await run({ main }, tests);

    expect(await recorded()).toBe(`app:
  - { pk: USER#1, sk: PROFILE, age: 36, at: <now>, big: { N: "12345678901234567890" }, "on": true, tags: { SS: [a, b] }, ttl: <now+30d s> }
  - { pk: ORDER#app.id#1, sk: <now>, lines: [{ n: 2 }] }
  - { pk: USER#1, sk: ORDER#app.id#1, gone: null, id: app.id#1 }
`);
    const again = await run({ main }, tests);
    expect([again.passed, again.problems]).toEqual([true, ""]);
  });
});
