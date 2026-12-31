import type { ConversionDiagnostic } from "../diagnostics.js";
import { type GeneratedCase } from "./openapi.js";
import { type ApiDocument, type ApiOperation, type OperationSelection } from "./operations.js";
import { SchemaValidator } from "./schema.js";
import type { BeforeSendHook, PostTestHook, TestCase, TestConfig, TestOperation, TestPhase, TestSuite } from "./types.js";
/** The coverage options are for the command; a run always returns its coverage. */
export interface PlanOptions extends Omit<TestConfig, "coverageReport" | "coverageReportFile">, OperationSelection {
    /** Path of the OpenAPI document, or of a folder of parts. */
    input?: string;
    /** The OpenAPI document itself, in place of `input`. */
    document?: unknown;
    suites?: TestSuite[];
    /** Paths of the suite files to load, in place of all those in `testDir`. */
    suiteFiles?: string[];
}
/** How the body of a response is checked. */
export type ValidationMode = "generated" | "safeParse" | "schema" | "example" | "none";
export interface PlannedCase {
    id: string;
    test: TestCase;
    suiteName: string;
    /** The suite, or a JSON pointer into the document. */
    source: string;
    phase: TestPhase;
    tags: string[];
    /** IDs of cases, all known. */
    dependsOn: string[];
    /** Dependencies that no case has. */
    missing: string[];
    beforeSend?: BeforeSendHook;
    postTest?: PostTestHook;
    generated?: GeneratedCase;
    /** The generated operation whose schemas check its response. */
    operation?: TestOperation;
    validation: ValidationMode;
    /** Set when it is not to run. */
    skip?: {
        reason: string;
        onPurpose: boolean;
    };
    /** The case it runs for, when it was not selected itself. */
    requiredBy?: string;
}
export interface Plan {
    /** In phase order: what depends on a case comes in the same phase or a later one. */
    cases: PlannedCase[];
    /** Every case, selected or not. */
    all: PlannedCase[];
    validator: SchemaValidator;
    diagnostics: ConversionDiagnostic[];
    document?: ApiDocument;
    prefixOf: (operation: ApiOperation) => string;
}
export declare function createPlan(options: PlanOptions): Promise<Plan>;
/** The method as it is sent. */
export declare function methodOf({ request }: TestCase): string;
export declare function pathnameOf(endpoint: string): string;
