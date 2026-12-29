import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { ConversionDiagnostic } from "../../diagnostics.js";
import { stableJson } from "../../emit.js";
import type { StorageConfig, StorageRow, TestResult } from "../types.js";
import {
  type ActualRow,
  Bindings,
  Comparison,
  type Difference,
  type ExpectedRow,
  groupBy,
  hidden,
  labelledCells,
  writtenRows,
} from "./compare.js";
import { type DataFile, flowText, readDataFile, readSchema, writeDataFile } from "./data-file.js";
import type { Database, Table } from "./database.js";
import { type Id, idKey, Labeller, mapText, type NamedTable } from "./labels.js";
import { Notation, type TimeSpan, type TimeSpec } from "./notation.js";

export interface StorageOptions {
  storage: Record<string, StorageConfig>;
  /** Whether `observe` is called after every case. */
  trace: boolean;
  onProgress: (message: string) => void;
}

export interface RunOutcome {
  results: TestResult[];
  /** Whether all cases of the project ran. */
  isFullRun: boolean;
}

interface Storage {
  name: string;
  config: StorageConfig;
  database: Database;
  env: Record<string, string>;
  before: DataFile;
  /** The tables as they were before any rows were loaded. */
  shape: Table[];
}

interface Change {
  caseId: string;
  /** The row, when the case deleted it. */
  deleted?: ActualRow;
}

/** What the final data of all storages comes to, compared at once as their IDs refer to each other. */
interface Review {
  differences: Map<string, Difference[]>;
  /** The rows to write for storages whose file does not exist. */
  written: Map<string, DataFile>;
  textOf: (row: ActualRow) => StorageRow;
}

const maxShown = 20;

/** The databases of one run: made, filled, given to the server, checked and removed. */
export class StorageSet {
  private readonly options: StorageOptions;
  private readonly storages: Storage[] = [];
  private readonly startedAt = Date.now();
  /** The IDs that labels in the starting data stand for. */
  private readonly labels = new Map<string, Id>();
  /** The text in the starting data that has IDs in it, in pieces. */
  private readonly texts = new Map<string, (string | Id)[]>();
  private readonly changes = new Map<string, Change[]>();
  private lastSeen = new Map<string, ActualRow>();

  constructor(options: StorageOptions) {
    this.options = options;
  }

  /** Makes and fills the databases. `close` is needed even when this fails. */
  async open(): Promise<void> {
    for (const [name, config] of Object.entries(this.options.storage)) {
      this.options.onProgress(`Preparing storage: ${name}`);
      await inStorage(name, async () => {
        const before: DataFile = config.beforePath === undefined ? new Map() : await readDataFile(config.beforePath);
        const database = await openDatabase(config, name);
        const storage: Storage = { name, config, database, env: {}, before, shape: [] };
        // From here on, close removes the database, whatever goes wrong.
        this.storages.push(storage);
        const env = variablesOf(config, database);
        storage.env = env;
        const other = this.storages.find((item) => item !== storage && Object.keys(env).some((key) => key in item.env));
        if (other) {
          const shared = Object.keys(env).find((key) => key in other.env);
          throw new Error(`it sets ${shared}, as ${other.name} does. Give one of them another variable with env.`);
        }
        const runDefault = (): Promise<void> => this.fill(storage);
        await (config.init ? config.init({ url: database.url, env, runDefault }) : runDefault());
      });
    }
    if (this.options.trace) {
      this.lastSeen = await this.snapshot();
    }
  }

  /** The variables that tell the server where the databases are. */
  get env(): Record<string, string> {
    return Object.assign({}, ...this.storages.map(({ env }) => env)) as Record<string, string>;
  }

  /** Notes which rows changed since the last call, as the work of a case. */
  async observe(caseId: string): Promise<void> {
    const current = await this.snapshot();
    for (const [id, row] of current) {
      const previous = this.lastSeen.get(id);
      if (!previous || stableJson(plain(previous.raw)) !== stableJson(plain(row.raw))) {
        this.note(id, { caseId });
      }
    }
    for (const [id, deleted] of this.lastSeen) {
      if (!current.has(id)) {
        this.note(id, { caseId, deleted });
      }
    }
    this.lastSeen = current;
  }

  /** Checks the final data. Call it once the server has stopped, and so written all it will. */
  async verify(outcome: RunOutcome): Promise<ConversionDiagnostic[]> {
    const tables = new Map<string, Table[]>();
    const problems: ConversionDiagnostic[] = [];
    const report = (name: string, error: unknown): void => {
      const message = `${name}: ${(error as Error).message}`;
      problems.push({ level: "error", code: "testing.storage", message, path: this.options.storage[name]!.afterPath });
    };
    const checked = this.storages.filter(({ config }) => config.afterPath !== undefined || config.verify);
    for (const { name, database } of checked) {
      try {
        tables.set(name, await database.read());
      } catch (error) {
        report(name, error);
      }
    }
    if (problems.length > 0) {
      // IDs refer to each other across storages, so one that cannot be read leaves nothing to compare.
      return problems;
    }
    let review: Promise<Review> | undefined;
    for (const { name, config, database, env } of checked) {
      const runDefault = async (): Promise<void> => {
        if (config.afterPath !== undefined && this.isComparable(name, config.afterPath, outcome)) {
          review ??= this.review(tables);
          await this.settle(name, config.afterPath, await review);
        }
      };
      try {
        await (config.verify
          ? config.verify({
              url: database.url,
              env,
              runDefault,
              tables: Object.fromEntries((tables.get(name) ?? []).map((table) => [table.name, table.rows])),
              ...outcome,
            })
          : runDefault());
      } catch (error) {
        report(name, error);
      }
    }
    return problems;
  }

  /** Removes the databases. Reports those it could not remove rather than hide the outcome of the run. */
  async close(): Promise<ConversionDiagnostic[]> {
    const removals = await Promise.allSettled(this.storages.map(({ database }) => database.remove()));
    return removals.flatMap((removal, index) =>
      removal.status === "fulfilled"
        ? []
        : [
            {
              level: "warning" as const,
              code: "testing.storageLeft",
              message: `${this.storages[index]!.name}: its database was not removed: ${(removal.reason as Error).message}`,
            },
          ],
    );
  }

  /** The default `init`. */
  private async fill(storage: Storage): Promise<void> {
    const { config, database, before } = storage;
    if (config.schemaPath !== undefined) {
      await database.applySchema!(await readSchema(config.schemaPath));
    }
    storage.shape = await database.read();
    if (before.size === 0) {
      return;
    }
    // MongoDB makes a collection when it gets its first document.
    const tables = [...before.keys()].map((name) => {
      const table = storage.shape.find((item) => item.name === name);
      if (!table && config.type !== "mongodb") {
        const known = storage.shape.map((item) => item.name).join(", ") || "none";
        throw new Error(`${config.beforePath}: there is no table ${name}. The tables are: ${known}.`);
      }
      return table ?? { name, key: ["_id"], integers: [], numbered: [], references: {}, rows: [] };
    });
    storage.shape = [...new Set([...storage.shape, ...tables])];
    const notation = new Notation(
      this.namedTables(new Map(this.storages.map((item) => [item.name, item.shape]))).map(({ label }) => label),
    );
    await database.load(async (insert) => {
      for (const table of tables) {
        for (const [index, row] of before.get(table.name)!.entries()) {
          try {
            await insert(table, this.resolveRow(row, table, storage, notation));
          } catch (error) {
            throw new Error(`${config.beforePath}: ${table.name}, row ${index + 1}: ${(error as Error).message}`, {
              cause: error,
            });
          }
        }
      }
    });
  }

  /** Puts values in place of the placeholders of the starting data. */
  private resolveRow(row: StorageRow, table: Table, storage: Storage, notation: Notation): StorageRow {
    const resolve = (text: string, column: string): unknown => {
      const parts = notation.parse(text);
      const values = parts.map((part) => {
        switch (part.kind) {
          case "text":
            return part.text;
          case "id":
            return this.idFor(part.name, part.label);
          case "time":
            return this.timeFor(part.time, text, table, column, storage.database);
          default:
            throw new Error(`${hidden} has no value to start from`);
        }
      });
      const [value = ""] = values;
      if (values.length !== 1) {
        if (parts.some(({ kind }) => kind === "id") && parts.every(({ kind }) => kind !== "time")) {
          const pieces = parts.map((part, index) =>
            part.kind === "id" ? this.labels.get(part.label)! : String(values[index]),
          );
          this.texts.set(values.join(""), pieces);
        }
        return values.join("");
      }
      const isId = parts[0]?.kind === "id";
      return isId && storage.config.type === "mongodb" && /^[\da-f]{24}$/.test(String(value)) ? { $oid: value } : value;
    };
    return Object.fromEntries(
      Object.entries(row).map(([column, value]) => [column, mapText(value, (text) => resolve(text, column))]),
    );
  }

  private idFor(name: string, label: string): string | number {
    const known = this.labels.get(label);
    const { table, database } = this.tableOf(name);
    const column = name.length > table.label.length ? name.slice(table.label.length + 1) : table.table.key[0];
    if (column === undefined || (table.table.key.length !== 1 && column === table.table.key[0])) {
      throw new Error(`${label} needs a table with one key column. Write the values out.`);
    }
    const isNumber = table.table.integers.includes(column);
    const raw = known?.raw ?? (isNumber ? label.split("#").at(-1)! : (database.newId?.() ?? randomUUID()));
    this.labels.set(label, { name, raw });
    return isNumber ? Number(raw) : raw;
  }

  private tableOf(name: string): { table: NamedTable; database: Database } {
    const named = this.namedTables(new Map(this.storages.map((item) => [item.name, item.shape])));
    const table = named
      .filter(({ label }) => name === label || name.startsWith(`${label}.`))
      .sort((left, right) => right.label.length - left.label.length)[0]!;
    return { table, database: this.storages.find((item) => item.name === table.storage)!.database };
  }

  private timeFor(time: TimeSpec, text: string, table: Table, column: string, database: Database): unknown {
    const date = new Date(this.startedAt + time.offset);
    if (time.unit) {
      return time.unit === "s" ? Math.floor(date.getTime() / 1000) : date.getTime();
    }
    if (table.integers.includes(column)) {
      throw new Error(`${column} is a number: write ${text.replace(">", " s>")} or ${text.replace(">", " ms>")}`);
    }
    if (time.base === "today") {
      return date.toISOString().slice(0, 10);
    }
    if (database.newId) {
      // MongoDB has a type for times.
      return { $date: date.toISOString() };
    }
    return database.timeText?.(date, table, column) ?? date.toISOString();
  }

  /** Names tables for labels: only those in more than one storage need the name of theirs. */
  private namedTables(tables: Map<string, Table[]>): NamedTable[] {
    const count = (name: string): number => [...tables.values()].flat().filter((table) => table.name === name).length;
    return [...tables].flatMap(([storage, own]) => {
      const labelOf = (name: string): string => (count(name) > 1 ? `${storage}.${name}` : name);
      return own.map((table) => ({
        storage,
        label: labelOf(table.name),
        table: {
          ...table,
          references: Object.fromEntries(
            Object.entries(table.references).map(([column, target]) => [column, labelOf(target)]),
          ),
        },
      }));
    });
  }

  private isComparable(name: string, file: string, { results, isFullRun }: RunOutcome): boolean {
    if (!isFullRun) {
      this.options.onProgress(`Storage ${name} is not compared, as only some of the cases ran`);
      return false;
    }
    if (existsSync(file)) {
      return true;
    }
    if (results.some(({ status }) => status !== "passed" && status !== "skipped")) {
      this.options.onProgress(`${file} is not recorded, as not all cases passed`);
      return false;
    }
    if (process.env.CI) {
      throw new Error(`${file} does not exist, and is not recorded in CI. Run the tests elsewhere, and commit it.`);
    }
    return true;
  }

  private async review(tables: Map<string, Table[]>): Promise<Review> {
    const span: TimeSpan = { start: this.startedAt, end: Date.now() };
    const compared = this.storages.filter(({ config }) => config.afterPath !== undefined);
    const files = new Map<string, DataFile>();
    for (const { name, config } of compared) {
      if (existsSync(config.afterPath!)) {
        files.set(name, await readDataFile(config.afterPath!));
      }
    }
    // Tables may have gone, or be known only from a storage that is not compared.
    const all = new Map(
      this.storages.map(({ name, shape }) => [
        name,
        withNames(tables.get(name) ?? shape, [...(files.get(name)?.keys() ?? [])]),
      ]),
    );
    const named = this.namedTables(all);
    const notation = new Notation(named.map(({ label }) => label));
    const labeller = new Labeller(named, notation, span, this.texts, (id) => this.isLiteral(id));
    const bindings = new Bindings();
    for (const [label, { name, raw }] of this.labels) {
      bindings.bind(label, idKey(name, raw));
    }

    const expected: ExpectedRow[] = [];
    const actual: ActualRow[] = [];
    const rowsOf = new Map<string, ActualRow[]>();
    for (const table of named) {
      const config = compared.find(({ name }) => name === table.storage)?.config;
      const id = `${table.storage}/${table.table.name}`;
      if (!config || isIgnored(config, table.table.name)) {
        continue;
      }
      const hide = (row: StorageRow): StorageRow => hideIgnored(row, config, table.table.name);
      const rows = table.table.rows.map((raw) => ({
        table: id,
        raw,
        key: table.table.key,
        cells: hide(labeller.label(table, raw)),
      }));
      rowsOf.set(id, rows);
      const file = files.get(table.storage);
      if (file) {
        actual.push(...rows);
        expected.push(...(file.get(table.table.name) ?? []).map((row) => ({ table: id, cells: hide(row) })));
      }
    }
    const { differences } = new Comparison({ expected, actual, ids: labeller.ids }, notation, span, bindings);
    const unrecorded = named.filter(
      ({ storage, table }) =>
        !files.has(storage) &&
        rowsOf.has(`${storage}/${table.name}`) &&
        (table.rows.length > 0 || !hasFixedTables(this.options.storage[storage]!)),
    );
    const rows = unrecorded.map(({ storage, table }) => rowsOf.get(`${storage}/${table.name}`)!);
    const written = new Map(
      compared.filter(({ name }) => !files.has(name)).map(({ name }): [string, DataFile] => [name, new Map()]),
    );
    for (const [index, cells] of writtenRows(rows, labeller.ids, bindings).entries()) {
      const { storage, table } = unrecorded[index]!;
      written.get(storage)!.set(table.name, cells);
    }
    return {
      differences: groupBy(differences, ({ table }) => table.slice(0, table.indexOf("/"))),
      written,
      textOf: (row) => labelledCells(row, labeller.ids, bindings),
    };
  }

  /** Records the data, or throws with how it differs. */
  private async settle(name: string, file: string, { written, differences, textOf }: Review): Promise<void> {
    const data = written.get(name);
    if (data) {
      await writeDataFile(file, data);
      this.options.onProgress(`Recorded ${file}. Check it for existing bugs, then commit it.`);
      return;
    }
    const found = differences.get(name) ?? [];
    if (found.length === 0) {
      return;
    }
    const shown = found.slice(0, maxShown).flatMap((difference) => this.describe(difference, textOf));
    const rest = found.length > maxShown ? [`  and ${found.length - maxShown} more`] : [];
    const hint = this.options.trace ? [] : ["To see which case made each difference, add --trace-storage."];
    throw new Error(
      [
        `the data after the run is not what ${file} has:`,
        ...shown,
        ...rest,
        "If it is right, delete the file and run again to record it.",
        ...hint,
      ].join("\n"),
    );
  }

  private describe({ table, expected, actual, columns }: Difference, textOf: Review["textOf"]): string[] {
    const name = table.slice(table.indexOf("/") + 1);
    const cases = this.options.trace ? ` (${this.causeOf(expected, actual)})` : "";
    if (!actual) {
      return [`  ${name}: missing ${flowText(expected!.cells)}${cases}`];
    }
    const cells = textOf(actual);
    if (!expected) {
      return [`  ${name}: unexpected ${flowText(cells)}${cases}`];
    }
    return [
      `  ${name}: ${flowText(expected.cells)}${cases}`,
      ...columns.map(
        (column) =>
          `    ${column.column}: expected ${flowText(column.expected)}, got ${flowText(cells[column.column])}`,
      ),
    ];
  }

  private causeOf(expected: ExpectedRow | undefined, actual: ActualRow | undefined): string {
    if (actual) {
      const changes = this.changes.get(rowId(actual)) ?? [];
      return changes.length > 0 ? `by ${caseNames(changes)}` : "by no case";
    }
    // A row that is gone has no counterpart, but one that a case deleted may look like it.
    const deletions = [...this.changes.values()]
      .flat()
      .filter(({ deleted }) => deleted?.table === expected!.table && hasSameKey(expected!, deleted));
    return deletions.length > 0 ? `deleted by ${caseNames(deletions)}` : "no case made it";
  }

  private note(id: string, change: Change): void {
    this.changes.set(id, [...(this.changes.get(id) ?? []), change]);
  }

  private async snapshot(): Promise<Map<string, ActualRow>> {
    const rows = new Map<string, ActualRow>();
    for (const { name, config, database } of this.storages) {
      for (const table of config.afterPath === undefined ? [] : await inStorage(name, () => database.read())) {
        for (const raw of table.rows) {
          const row = { table: `${name}/${table.name}`, raw, cells: raw, key: table.key };
          rows.set(rowId(row), row);
        }
      }
    }
    return rows;
  }

  /** Whether the starting data has the ID as it is, so that it is the same in every run. */
  private isLiteral({ name, raw }: Id): boolean {
    this.literals ??= literalsOf(
      this.storages,
      this.namedTables(new Map(this.storages.map(({ name: storage, shape }) => [storage, shape]))),
    );
    return /^\d+$/.test(raw) ? this.literals.numbers.has(idKey(name, raw)) : this.literals.text.includes(raw);
  }

  private literals?: { numbers: Set<string>; text: string };
}

function literalsOf(storages: Storage[], tables: NamedTable[]): { numbers: Set<string>; text: string } {
  const numbers = new Set<string>();
  for (const { storage, label, table } of tables) {
    const rows = storages.find(({ name }) => name === storage)!.before.get(table.name) ?? [];
    for (const value of rows.map((row) => row[table.key[0] ?? ""])) {
      if (typeof value === "number") {
        numbers.add(idKey(label, String(value)));
      }
    }
  }
  const text = storages.flatMap(({ before }) => [...before.values()].map((rows) => JSON.stringify(rows))).join("\n");
  return { numbers, text };
}

async function inStorage<T>(name: string, action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    throw new Error(`Storage ${name}: ${(error as Error).message}`, { cause: error });
  }
}

/** Only the adapter in use is loaded, and with it its driver. */
async function openDatabase({ type, url = "", databaseId = "" }: StorageConfig, name: string): Promise<Database> {
  switch (type) {
    case "postgres":
      return (await import("./postgres.js")).openPostgres(url, name);
    case "mysql":
      return (await import("./mysql.js")).openMysql(url, name);
    case "mongodb":
      return (await import("./mongodb.js")).openMongodb(url, name);
    case "dynamodb":
      return (await import("./dynamodb.js")).openDynamodb(url);
    case "redis":
      return (await import("./redis.js")).openRedis(url);
    case "d1":
      return (await import("./sqlite.js")).openD1(databaseId);
    case "sqlite":
      return (await import("./sqlite.js")).openSqlite();
    default:
      return type satisfies never;
  }
}

function variablesOf({ env }: StorageConfig, { url, variables }: Database): Record<string, string> {
  if (typeof env === "function") {
    return env(variables);
  }
  // The URL is in the first one.
  return env === undefined ? variables : { [env]: url, ...Object.fromEntries(Object.entries(variables).slice(1)) };
}

/** The tables of Redis are its types, of which most are empty. */
function hasFixedTables({ type }: StorageConfig): boolean {
  return type === "redis";
}

function withNames(tables: Table[], names: string[]): Table[] {
  const added = names.filter((name) => !tables.some((table) => table.name === name));
  return [...tables, ...added.map((name) => ({ name, key: [], integers: [], numbered: [], references: {}, rows: [] }))];
}

function isIgnored({ ignore = [] }: StorageConfig, table: string): boolean {
  return ignore.includes(table);
}

/** Keeps whether there is a value, which does not differ between runs. */
function hideIgnored(row: StorageRow, { ignore = [] }: StorageConfig, table: string): StorageRow {
  return Object.fromEntries(
    Object.entries(row).map(([column, value]) => {
      const isHidden = ignore.includes(`${table}.${column}`) || ignore.includes(`*.${column}`);
      return [column, isHidden && value !== null ? hidden : value];
    }),
  );
}

function plain(row: StorageRow): StorageRow {
  return mapText(row, (text) => text) as StorageRow;
}

/** Identifies a row for as long as its key stays the same. */
function rowId({ table, key, raw }: ActualRow): string {
  const identity = key.length > 0 ? key.map((column) => raw[column] ?? null) : plain(raw);
  return `${table} ${stableJson(identity)}`;
}

function hasSameKey({ cells }: ExpectedRow, { key, raw }: ActualRow): boolean {
  return key.length > 0 && key.every((column) => cells[column] === raw[column]);
}

function caseNames(changes: Change[]): string {
  return [...new Set(changes.map(({ caseId }) => caseId))].join(", ");
}
