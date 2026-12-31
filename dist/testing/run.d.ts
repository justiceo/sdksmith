import type { ConversionDiagnostic } from "../diagnostics.js";
import { type OperationCoverage } from "./coverage.js";
import { type RequestHandler } from "./http.js";
import { type Plan, type PlanOptions } from "./plan.js";
import type { TestResult, TestStatus } from "./types.js";
/** What happens during a run. Errors a reporter throws are reported as diagnostics. */
export interface TestReporter {
    onRunStart?(cases: {
        operationId: string;
        testName: string;
        suiteName: string;
    }[]): void;
    onResult?(result: TestResult): void;
    /** Preparing storage, and building and starting the server. */
    onProgress?(message: string): void;
}
export interface RunOptions extends PlanOptions {
    /** Handles the requests in this process, in place of a server. */
    fetch?: RequestHandler;
    /** Stops the run. Teardown cases still run. */
    signal?: AbortSignal;
    reporter?: TestReporter;
    /** Whether these are all the cases of the project. Stored data is only compared then. Default: when all are selected. */
    isFullRun?: boolean;
}
export type RunSummary = Record<TestStatus, number> & {
    total: number;
};
export interface TestRun {
    passed: boolean;
    /** Whether `signal` stopped it. */
    interrupted: boolean;
    summary: RunSummary;
    /** In the order of the plan, one for each attempt. */
    results: TestResult[];
    diagnostics: ConversionDiagnostic[];
    /** Present when there is a document. */
    coverage?: OperationCoverage[];
}
/** Plans and runs test cases. Rejects when the run cannot start; failed cases are in the result. */
export declare function runTests(options: RunOptions): Promise<TestRun>;
export declare function runPlan(plan: Plan, options: RunOptions): Promise<TestRun>;
