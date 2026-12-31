import type { SchemaDialect, SchemaMap } from "../core.js";
import type { SafeParser } from "./types.js";
type ObjectMap = Record<string, unknown>;
export interface SchemaIssue {
    /** JSON pointer into the data; empty for the data itself. */
    path: string;
    message: string;
    /** The schema keyword the data breaks. */
    keyword?: string;
}
export declare function isSafeParser(schema: unknown): schema is SafeParser;
export declare function safeParseIssues(schema: SafeParser, data: unknown): SchemaIssue[];
/** Checks data against the schemas of one OpenAPI document as they are written, without generated code. */
export declare class SchemaValidator {
    private readonly schemas;
    private readonly dialect;
    /** A component's schema ID is its position: names may hold characters that a URI cannot. */
    private readonly ids;
    private readonly problems;
    private readonly compiled;
    private modules?;
    private ajv?;
    constructor(schemas?: SchemaMap, dialect?: SchemaDialect);
    /** Loads Ajv, which `issues` needs. */
    load(): Promise<void>;
    /** Throws when the schema itself is invalid. */
    issues(schema: unknown, data: unknown): SchemaIssue[];
    /** What stands in the way of checking against a schema, looking through its references. */
    inspect(schema: unknown): {
        problem?: string;
        hasCelRules: boolean;
    };
    /** The schema a chain of references ends at. */
    resolve(schema: unknown): ObjectMap | undefined;
    component(name: string): unknown;
    private componentName;
    private isCyclicAlias;
    private compile;
    private createAjv;
    /** The schema as JSON Schema 2020-12, with the document's own references pointing at its components. */
    private normalize;
}
export {};
