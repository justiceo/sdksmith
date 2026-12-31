import type { StorageRow } from "../types.js";
import type { Table } from "./database.js";
import { type Notation, type TimeSpan } from "./notation.js";
/** A generated ID found in stored data. */
export interface Id {
    /** The table it is named after, or `table.column`. */
    name: string;
    raw: string;
}
export interface NamedTable {
    storage: string;
    /** Its name in labels: that of the table, after its storage's when several have one. */
    label: string;
    table: Table;
}
/** Stands for an ID in text, by its index. A private-use character, so that no data has it. */
export declare const mark = "\uE0FF";
export declare function markOf(index: number): string;
export declare function replaceMarks(text: string, replace: (index: number) => string): string;
/** Applies a function to every string in a value, keys included. */
export declare function mapText(value: unknown, change: (text: string) => unknown): unknown;
/** The text in what MongoDB writes as `{ $oid }` or `{ $date }`; any other value as it is. */
export declare function unwrapped(value: unknown): unknown;
/** Finds the generated IDs and times in stored data, and marks them. */
export declare class Labeller {
    readonly ids: Id[];
    private readonly indexes;
    private readonly priorities;
    private readonly notation;
    private readonly span;
    private readonly texts;
    private readonly isLiteral;
    private readonly bySingular;
    private readonly keyPattern?;
    /**
     * `texts` says where the IDs are in text that the starting data has. `isLiteral` says which IDs that data spells
     * out: they are the same in every run.
     */
    constructor(tables: NamedTable[], notation: Notation, span: TimeSpan, texts: ReadonlyMap<string, (string | Id)[]>, isLiteral: (id: Id) => boolean);
    indexOf(name: string, raw: string): number | undefined;
    /** The row with a mark for each ID, times relative to the run, and other text escaped. */
    label(table: NamedTable, row: StorageRow): StorageRow;
    private findIds;
    /** The same ID may be found in several places. Its name comes from the best one, whatever its value is. */
    private add;
    private labelValue;
    private labelNumber;
    private labelText;
    private markFor;
}
/** Numbers are only unique within a table; other IDs are the same wherever they are. */
export declare function idKey(name: string, raw: string): string;
