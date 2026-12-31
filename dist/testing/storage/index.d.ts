import type { ConversionDiagnostic } from "../../diagnostics.js";
import type { StorageConfig, TestResult } from "../types.js";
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
/** The databases of one run: made, filled, given to the server, checked and removed. */
export declare class StorageSet {
    private readonly options;
    private readonly storages;
    private readonly startedAt;
    /** The IDs that labels in the starting data stand for. */
    private readonly labels;
    /** The text in the starting data that has IDs in it, in pieces. */
    private readonly texts;
    private readonly changes;
    private lastSeen;
    constructor(options: StorageOptions);
    /** Makes and fills the databases. `close` is needed even when this fails. */
    open(): Promise<void>;
    /** The variables that tell the server where the databases are. */
    get env(): Record<string, string>;
    /** Notes which rows changed since the last call, as the work of a case. */
    observe(caseId: string): Promise<void>;
    /** Checks the final data. Call it once the server has stopped, and so written all it will. */
    verify(outcome: RunOutcome): Promise<ConversionDiagnostic[]>;
    /** Removes the databases. Reports those it could not remove rather than hide the outcome of the run. */
    close(): Promise<ConversionDiagnostic[]>;
    /** The default `init`. */
    private fill;
    /** Puts values in place of the placeholders of the starting data. */
    private resolveRow;
    private idFor;
    private tableOf;
    private timeFor;
    /** Names tables for labels: only those in more than one storage need the name of theirs. */
    private namedTables;
    private isComparable;
    private review;
    /** Records the data, or throws with how it differs. */
    private settle;
    private describe;
    private causeOf;
    private note;
    private snapshot;
    /** Whether the starting data has the ID as it is, so that it is the same in every run. */
    private isLiteral;
    private literals?;
}
