import type { StorageRow } from "../types.js";
import { type Id } from "./labels.js";
import { type Notation, type TimeSpan } from "./notation.js";
/** A row of a data file. */
export interface ExpectedRow {
    /** The table, unique among all storages. */
    table: string;
    cells: StorageRow;
}
/** A stored row, as it is and with its IDs marked. */
export interface ActualRow extends ExpectedRow {
    raw: StorageRow;
    key: string[];
}
export interface Difference {
    table: string;
    expected?: ExpectedRow;
    actual?: ActualRow;
    /** What differs between the two, by column. */
    columns: {
        column: string;
        expected: unknown;
        actual: unknown;
    }[];
}
export declare const hidden = "<any>";
/** Which ID each label of the data files stands for: at most one, and each ID has at most one label. */
export declare class Bindings {
    private readonly ids;
    private readonly labels;
    labelOf(key: string): string | undefined;
    keyOf(label: string): string | undefined;
    bind(label: string, key: string): void;
}
/**
 * Compares rows of all storages at once. Rows have no order, and IDs differ in every run, so rows are first told apart
 * by everything but their IDs, then by the rows they refer to and that refer to them, and so on.
 */
export declare class Comparison {
    readonly differences: Difference[];
    readonly bindings: Bindings;
    private readonly expected;
    private readonly actual;
    private readonly matcher;
    private readonly pairs;
    constructor({ expected, actual, ids }: {
        expected: ExpectedRow[];
        actual: ActualRow[];
        ids: Id[];
    }, notation: Notation, span: TimeSpan, bindings: Bindings);
    private pairAlike;
    private pair;
    /** Pairs what is left by how much is equal, to show a changed row as one difference rather than two. */
    private pairSimilar;
    /** The share of columns that match, a little less for each ID that is not settled. An equal key is decisive. */
    private score;
    private collectDifferences;
}
export declare function groupBy<T>(items: T[], keyOf: (item: T) => string): Map<string, T[]>;
/**
 * Orders the rows of each table by what is the same in every run, and numbers their IDs in that order. Tables whose rows
 * refer to others wait for those to be numbered.
 */
export declare function writtenRows(tables: ActualRow[][], ids: Id[], bindings: Bindings): StorageRow[][];
/** The cells as a data file has them. */
export declare function labelledCells({ cells }: ActualRow, ids: Id[], bindings: Bindings): StorageRow;
