import type { StorageRow } from "../types.js";
import type { SchemaFile } from "./database.js";
/** Rows by table, as a data file has them. */
export type DataFile = Map<string, StorageRow[]>;
/** Reads a data file: a list of rows for each table. */
export declare function readDataFile(file: string): Promise<DataFile>;
/** Writes one row per line. Failing rather than replacing a file that appeared meanwhile. */
export declare function writeDataFile(file: string, tables: DataFile): Promise<void>;
/** A value as YAML, on one line. */
export declare function flowText(value: unknown): string;
/** The schema files under a path, in the order of their names, without what would undo them. */
export declare function readSchema(schemaPath: string): Promise<SchemaFile[]>;
