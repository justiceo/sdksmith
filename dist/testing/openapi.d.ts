import type { ConversionDiagnostic } from "../diagnostics.js";
import { type ApiDocument, type ApiOperation } from "./operations.js";
import { SchemaValidator } from "./schema.js";
import type { TestCase, TestConfig } from "./types.js";
type ObjectMap = Record<string, unknown>;
/** A case made from the document, and what it was made from. */
export interface GeneratedCase {
    test: TestCase & {
        operationId: string;
    };
    operation: ApiOperation;
    /** The Response Object its response must match. */
    documented?: ObjectMap;
    negative: boolean;
    /** Why it cannot run, although nobody asked to skip it. */
    problem?: string;
}
export declare class CaseBuilder {
    readonly validator: SchemaValidator;
    private readonly root;
    private readonly operations;
    private readonly securitySchemes;
    private readonly config;
    private readonly diagnostics;
    private readonly links;
    private readonly keys;
    constructor(document: ApiDocument, config: TestConfig, diagnostics: ConversionDiagnostic[]);
    /** One case for each distinctly named example of an operation, or a single one. */
    cases(operation: ApiOperation): GeneratedCase[];
    private build;
    private fill;
    private exampleExtension;
    private parameterValue;
    private bodyValue;
    /** The example named `key`, else the first one, else what the schema gives. */
    private exampleValue;
    private namedValue;
    private synthesize;
    private expectation;
    /** The documented response to refused credentials. A document that has none still requires credentials. */
    private refusal;
    /** The alternatives of an operation. An empty one allows anonymous access. */
    private requirementsOf;
    /** The auth hooks a request needs: those of the first security requirement that has them all. */
    private authOf;
    /** Where the selected server mounts the operation, or "" when that is unknown. */
    prefixOf(operation: ApiOperation): string;
    private serverPrefix;
    private linksOf;
    /** The links into an operation that can be followed: their source must have a single case to take the value from. */
    private linksTo;
    private negativeCases;
    /** Requests whose credentials the server must refuse, made from the first valid case. */
    private refusedCases;
    private authFaults;
    private credentialParameters;
    private credentialParameter;
    /** Requests that break one constraint each, made from the first valid case. */
    private mutatedCases;
    private mutations;
}
/** The hook of a scheme's variant. A lone function is its `valid` one. */
export declare function authHook(config: Pick<TestConfig, "auth">, scheme: string, variant: string): import("./types.js").AuthHook | undefined;
export declare function expectsSuccess({ test }: {
    test: TestCase;
}): boolean;
export {};
