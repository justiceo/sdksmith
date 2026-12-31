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
export declare function temporaryName(storage: string): string;
/** Puts another database into a URL that may name one, or several hosts. */
export declare function withDatabase(url: string, database: string): string;
/** A number when that loses nothing, else the text. */
export declare function exactNumber(text: string): number | string;
export declare function binaryText(data: Uint8Array): string;
export declare function binaryOf(text: string): Buffer | undefined;
/** Parses text that holds a JSON object or array, for databases that have no type for them. */
export declare function parsedJson(value: unknown): unknown;
/** Loads an optional peer dependency, or says how to install it. */
export declare function importDriver<T>(name: string, type: string, load: () => Promise<T>): Promise<T>;
