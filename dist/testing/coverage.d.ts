import { type Plan } from "./plan.js";
import type { TestResult } from "./types.js";
export type CoverageStatus = "passed" | "failed" | "skipped" | "covered-by-suite" | "not-selected" | "uncovered";
export interface OperationCoverage {
    method: string;
    path: string;
    operationId: string;
    status: CoverageStatus;
    /** Why it was skipped, or the case that covers it. */
    detail?: string;
    /** Of the cases made from its examples: how many passed, and how many there are. */
    passed: number;
    total: number;
    /** Negative cases that ran. */
    negative: number;
}
/** Which operations a run exercised. A failed case is never hidden by another that passed. */
export declare function buildCoverage(plan: Plan, results: TestResult[]): OperationCoverage[];
export declare function formatCoverage(rows: OperationCoverage[]): string;
/** Lines up every column but the last. */
export declare function table(rows: string[][]): string[];
