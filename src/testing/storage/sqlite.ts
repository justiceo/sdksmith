import { createHash, createHmac } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { StorageRow } from "../types.js";
import {
  binaryOf,
  binaryText,
  type Database,
  type InsertRow,
  parsedJson,
  type SchemaFile,
  type Table,
} from "./database.js";

type Value = string | number | bigint | Uint8Array;

interface Connection {
  exec(sql: string): void;
  all(sql: string, ...values: (Value | null)[]): Record<string, unknown>[];
  close(): void;
}

/** Opens a file with what the runtime has built in. */
async function connect(file: string): Promise<Connection> {
  if (process.versions.bun) {
    // Bun has no node:sqlite. The name is not a literal, as only Bun has types for it.
    const name = "bun:sqlite";
    const { Database: BunDatabase } = await import(name);
    const database = new BunDatabase(file, { create: true, readwrite: true, safeIntegers: true });
    return {
      exec: (sql) => database.exec(sql),
      all: (sql, ...values) => database.query(sql).all(...values),
      close: () => database.close(),
    };
  }
  let sqlite: typeof import("node:sqlite");
  try {
    sqlite = await import("node:sqlite");
  } catch (error) {
    throw new Error("A sqlite or d1 storage needs Node 22.13 or later, or Bun.", { cause: error });
  }
  const database = new sqlite.DatabaseSync(file);
  return {
    exec: (sql) => database.exec(sql),
    all: (sql, ...values) => {
      const statement = database.prepare(sql);
      statement.setReadBigInts(true);
      return statement.all(...values) as Record<string, unknown>[];
    },
    close: () => database.close(),
  };
}

export async function openSqlite(): Promise<Database> {
  const folder = await mkdtemp(path.join(tmpdir(), "sdksmith-sqlite-"));
  const file = path.join(folder, "database.sqlite");
  // biome-ignore lint/style/useNamingConvention: environment variables are upper case
  return new SqliteDatabase(folder, file, `file:${file}`, { DATABASE_URL: `file:${file}` });
}

/** The SQLite file in which `wrangler dev --persist-to <folder>` keeps a D1 database. */
export async function openD1(databaseId: string): Promise<Database> {
  const folder = await mkdtemp(path.join(tmpdir(), "sdksmith-d1-"));
  const namespace = "miniflare-D1DatabaseObject";
  const directory = path.join(folder, "v3", "d1", namespace);
  await mkdir(directory, { recursive: true });
  // The ID that Miniflare derives for the Durable Object behind the database.
  const key = createHash("sha256").update(namespace).digest();
  const sign = (data: string | Buffer): Buffer => createHmac("sha256", key).update(data).digest().subarray(0, 16);
  const name = sign(databaseId);
  const file = path.join(directory, `${Buffer.concat([name, sign(name)]).toString("hex")}.sqlite`);
  // biome-ignore lint/style/useNamingConvention: environment variables are upper case
  return new SqliteDatabase(folder, file, folder, { D1_PERSIST_TO: folder });
}

class SqliteDatabase implements Database {
  readonly url: string;
  readonly variables: Record<string, string>;
  private readonly folder: string;
  private readonly file: string;

  constructor(folder: string, file: string, url: string, variables: Record<string, string>) {
    this.folder = folder;
    this.file = file;
    this.url = url;
    this.variables = variables;
  }

  async applySchema(files: SchemaFile[]): Promise<void> {
    await this.use((connection) => {
      for (const { path: name, text } of files) {
        try {
          connection.exec(text);
        } catch (error) {
          throw new Error(`${name}: ${(error as Error).message}`, { cause: error });
        }
      }
    });
  }

  /** As CURRENT_TIMESTAMP spells it, where the column says it is a time. */
  timeText(time: Date, table: Table, column: string): string {
    const text = time.toISOString();
    return this.timeColumns.has(`${table.name}.${column}`) ? text.slice(0, 19).replace("T", " ") : text;
  }

  private readonly timeColumns = new Set<string>();

  async load(insertAll: (insert: InsertRow) => Promise<void>): Promise<void> {
    await this.use(async (connection) => {
      connection.exec("PRAGMA foreign_keys = OFF; BEGIN");
      await insertAll(async (table, row) => {
        const columns = Object.keys(row);
        const values = columns.length === 0 ? "DEFAULT VALUES" : `VALUES (${columns.map(() => "?").join(", ")})`;
        const names = columns.length === 0 ? "" : `(${columns.map(quote).join(", ")})`;
        connection.all(`INSERT INTO ${quote(table.name)} ${names} ${values}`, ...Object.values(row).map(toValue));
      });
      const [orphan] = connection.all("PRAGMA foreign_key_check");
      if (orphan) {
        throw new Error(
          `Row ${orphan.rowid} of ${orphan.table} refers to a row of ${orphan.parent} that is not there.`,
        );
      }
      connection.exec("COMMIT");
    });
  }

  async read(): Promise<Table[]> {
    return this.use((connection) => {
      const names = connection
        .all("PRAGMA table_list")
        // Names with _cf_ belong to D1, and shadow tables to a virtual one.
        .filter(
          ({ schema, name, type }) => schema === "main" && type === "table" && !/^(?:sqlite_|_cf_)/.test(String(name)),
        )
        .map(({ name }) => String(name))
        .sort();
      return names.map((name) => this.readTable(connection, name));
    });
  }

  async remove(): Promise<void> {
    await rm(this.folder, { recursive: true, force: true });
  }

  private readTable(connection: Connection, name: string): Table {
    // Generated columns are "hidden": they follow from the others.
    const columns = connection.all(`PRAGMA table_xinfo(${quote(name)})`).filter(({ hidden }) => Number(hidden) === 0);
    const named = (matches: (column: Record<string, unknown>) => boolean): string[] =>
      columns.filter(matches).map((column) => String(column.name));
    const key = named(({ pk }) => Number(pk) > 0);
    const integers = named(({ type }) => /int/i.test(String(type)));
    for (const column of named(({ type }) => /date|timestamp/i.test(String(type)))) {
      this.timeColumns.add(`${name}.${column}`);
    }
    const selected = columns.map((column) => quote(String(column.name))).join(", ");
    return {
      name,
      key,
      integers,
      // Such a column is the row's own number.
      numbered: key.length === 1 ? named(({ pk, type }) => Number(pk) > 0 && /^integer$/i.test(String(type))) : [],
      references: Object.fromEntries(
        connection
          .all(`PRAGMA foreign_key_list(${quote(name)})`)
          .map(({ from, table }) => [String(from), String(table)]),
      ),
      rows: connection
        .all(`SELECT ${selected} FROM ${quote(name)}`)
        .map(
          (row) =>
            Object.fromEntries(
              Object.entries(row).flatMap(([column, value]) => (value === null ? [] : [[column, fromValue(value)]])),
            ) as StorageRow,
        ),
    };
  }

  /** Connects for as long as it takes, so that the server is not kept from the file. */
  private async use<T>(action: (connection: Connection) => T | Promise<T>): Promise<T> {
    const connection = await connect(this.file);
    try {
      return await action(connection);
    } finally {
      connection.close();
    }
  }
}

function quote(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

function toValue(value: unknown): Value | null {
  if (typeof value === "boolean") {
    return value ? 1 : 0;
  }
  if (typeof value === "string") {
    return binaryOf(value) ?? value;
  }
  return value !== null && typeof value === "object" ? JSON.stringify(value) : ((value ?? null) as number | null);
}

function fromValue(value: unknown): unknown {
  if (typeof value === "bigint") {
    return Number.isSafeInteger(Number(value)) ? Number(value) : String(value);
  }
  return value instanceof Uint8Array ? binaryText(value) : parsedJson(value);
}
