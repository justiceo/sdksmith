import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";
import { asRecord } from "../../emit.js";
import type { StorageRow } from "../types.js";
import type { SchemaFile } from "./database.js";

/** Rows by table, as a data file has them. */
export type DataFile = Map<string, StorageRow[]>;

/** Reads a data file: a list of rows for each table. */
export async function readDataFile(file: string): Promise<DataFile> {
  let parsed: unknown;
  try {
    // Whole numbers arrive as BigInt, so that long ones can be kept exactly.
    parsed = parse(await readFile(file, "utf8"), { intAsBigInt: true, maxAliasCount: -1 }) ?? {};
  } catch (error) {
    throw new Error(`Cannot read ${file}: ${(error as Error).message}`, { cause: error });
  }
  const tables = asRecord(parsed);
  if (!tables) {
    throw new Error(`${file} must have a list of rows for each table.`);
  }
  return new Map(
    Object.entries(tables).map(([table, rows]) => {
      if (rows !== null && !(Array.isArray(rows) && rows.every(asRecord))) {
        throw new Error(`${file}: ${table} must be a list of rows, such as "- { id: 1 }".`);
      }
      return [table, plainNumbers(rows ?? []) as StorageRow[]];
    }),
  );
}

function plainNumbers(value: unknown): unknown {
  if (typeof value === "bigint") {
    return Number.isSafeInteger(Number(value)) ? Number(value) : String(value);
  }
  if (Array.isArray(value)) {
    return value.map(plainNumbers);
  }
  const object = asRecord(value);
  return object ? Object.fromEntries(Object.entries(object).map(([key, item]) => [key, plainNumbers(item)])) : value;
}

const header = `# The data after a run, recorded by sdksmith. Check it for existing bugs, then commit it.
# From then on, a full run that ends differently fails. To record it again, delete this file.
`;

/** Writes one row per line. Failing rather than replacing a file that appeared meanwhile. */
export async function writeDataFile(file: string, tables: DataFile): Promise<void> {
  const lines = [...tables].map(([table, rows]) =>
    rows.length === 0
      ? `${flowText(table)}: []\n`
      : `${flowText(table)}:\n${rows.map((row) => `  - ${flowText(row)}\n`).join("")}`,
  );
  await writeFile(file, `${header}\n${lines.join("\n")}`, { encoding: "utf8", flag: "wx" });
}

/** A value as YAML, on one line. */
export function flowText(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(flowText).join(", ")}]`;
  }
  const object = asRecord(value);
  if (object) {
    const entries = Object.entries(object).filter(([, item]) => item !== undefined);
    return entries.length === 0
      ? "{}"
      : `{ ${entries.map(([key, item]) => `${flowText(key)}: ${flowText(item)}`).join(", ")} }`;
  }
  return typeof value === "string" && isPlain(value) ? value : JSON.stringify(value ?? null);
}

/** Whether text needs no quotes, as a value or as a key. */
function isPlain(text: string): boolean {
  if (!/^[\w<\\$/][^\n\r\t[\]{},"'`]*$/.test(text) || /:$|: | #|\s$/.test(text)) {
    return false;
  }
  return !/^[\d.]/.test(text) && !/^(?:true|false|null|yes|no|on|off|~)$/i.test(text)
    ? true
    : typeof parse(text) === "string" && !/^(?:yes|no|on|off)$/i.test(text);
}

const undoMarker = /^--\s*(?:migrate:down|\+goose down)\b/im;

/** The schema files under a path, in the order of their names, without what would undo them. */
export async function readSchema(schemaPath: string): Promise<SchemaFile[]> {
  let files = [schemaPath];
  if ((await stat(schemaPath)).isDirectory()) {
    const names = await readdir(schemaPath, { recursive: true });
    files = names
      .filter((name) => /\.(?:sql|json|ya?ml)$/i.test(name) && !/[._]down\.sql$/i.test(name))
      // Migration tools keep notes for themselves beside the migrations.
      .filter((name) => !name.split(path.sep).includes("meta"))
      .sort((left, right) => left.localeCompare(right, "en", { numeric: true }))
      .map((name) => path.join(schemaPath, name));
  }
  if (files.length === 0) {
    throw new Error(`${schemaPath} has no schema files.`);
  }
  return Promise.all(
    files.map(async (file) => ({ path: file, text: (await readFile(file, "utf8")).split(undoMarker)[0]! })),
  );
}
