import { randomBytes } from "node:crypto";
import type { StorageRow } from "../types.js";

export interface Table {
  name: string;
  /** The columns that identify a row; empty when there are none. */
  key: string[];
  /** Columns that hold whole numbers. */
  integers: string[];
  /** Columns the database numbers by itself. */
  numbered: string[];
  /** The table whose key a column holds. */
  references: Record<string, string>;
  rows: StorageRow[];
}

export interface SchemaFile {
  path: string;
  text: string;
}

/** Inserts one row, which holds plain JSON values. */
export type InsertRow = (table: Table, row: StorageRow) => Promise<void>;

/**
 * A database made for one run. Values are what JSON can hold: times are ISO 8601 text, binary data is `\x` and
 * hexadecimal digits, and numbers that JavaScript cannot hold exactly are text.
 */
export interface Database {
  url: string;
  /** Tells the server where it is. The first one is the URL. */
  variables: Record<string, string>;
  applySchema?(files: SchemaFile[]): Promise<void>;
  /** Spells a time for a column. Default: ISO 8601. */
  timeText?(time: Date, table: Table, column: string): string;
  /** Makes an ID for a column that is not a number. Default: a UUID. */
  newId?(): string;
  /** Calls `insertAll` when it is ready for rows, and checks and completes them afterwards. */
  load(insertAll: (insert: InsertRow) => Promise<void>): Promise<void>;
  read(): Promise<Table[]>;
  /** Deletes the database and disconnects. */
  remove(): Promise<void>;
}

export function temporaryName(storage: string): string {
  const readable = storage.toLowerCase().replace(/\W/g, "_").slice(0, 30);
  return `sdksmith_${readable}_${randomBytes(4).toString("hex")}`;
}

/** Puts another database into a URL that may name one, or several hosts. */
export function withDatabase(url: string, database: string): string {
  const [, server, , query = ""] = /^([a-z][\w+]*:\/\/[^/?]*)(\/[^?]*)?(\?.*)?$/i.exec(url) ?? [];
  if (server === undefined) {
    // Without the URL, which may hold a password.
    throw new Error("url is not the URL of a database server, such as postgres://localhost:5432.");
  }
  return `${server}/${database}${query}`;
}

/** A number when that loses nothing, else the text. */
export function exactNumber(text: string): number | string {
  return String(Number(text)) === text ? Number(text) : text;
}

export function binaryText(data: Uint8Array): string {
  return `\\x${Buffer.from(data).toString("hex")}`;
}

export function binaryOf(text: string): Buffer | undefined {
  return /^\\x(?:[\da-f]{2})*$/i.test(text) ? Buffer.from(text.slice(2), "hex") : undefined;
}

/** Parses text that holds a JSON object or array, for databases that have no type for them. */
export function parsedJson(value: unknown): unknown {
  if (typeof value !== "string" || !/^\s*[[{]/.test(value)) {
    return value;
  }
  try {
    return JSON.parse(value);
  } catch {
    // It only looks like JSON.
    return value;
  }
}

/** Loads an optional peer dependency, or says how to install it. */
export async function importDriver<T>(name: string, type: string, load: () => Promise<T>): Promise<T> {
  try {
    return await load();
  } catch (error) {
    throw new Error(`A ${type} storage needs ${name} (npm install -D ${name}): ${(error as Error).message}`, {
      cause: error,
    });
  }
}
