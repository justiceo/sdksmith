import { type HttpMethod } from "./core.js";
export interface LintIssue {
    rule: string;
    message: string;
    /** JSON pointer to what the issue is about. */
    path: string;
    /** The file that defines it, when the document's source is known. */
    file?: string;
}
export type LintReport = Omit<LintIssue, "file">;
export interface LintOperation {
    method: HttpMethod;
    /** The path template, such as "/pets/{petId}". */
    path: string;
    /** JSON pointer to the operation. */
    pointer: string;
    operation: Record<string, unknown>;
    pathItem: Record<string, unknown>;
    file?: string;
}
export interface LintContext {
    /** The file that defines the value at a JSON pointer, when the document's source is known. */
    fileOf(pointer: string): string | undefined;
    operations: LintOperation[];
}
/** A house rule: looks at the document and reports what breaks the rule. */
export type LintRule = (document: Record<string, unknown>, report: (issue: LintReport) => void, context: LintContext) => void;
/** Every rule is off until it is given a value. */
export interface LintRules {
    /**
     * "required": every operation has an operationId that is unique and a valid identifier. With a prefix, it also
     * starts with its file's base name or its first tag, in camel case ("domain-dns" gives "domainDns...").
     */
    operationId?: "required" | {
        prefix: "file" | "tag";
    };
    /** "required": at least one tag. "file": exactly one, equal to the base name of the file the operation is in. */
    tag?: "file" | "required";
    /** Every operation has a summary. */
    summary?: boolean;
    security?: {
        /** The scheme names an operation (or the document) may require; `*` stands for any run of characters. */
        allowed?: string[];
        /** Every operation states its own `security` instead of inheriting the document's. */
        explicit?: boolean;
    };
    responses?: {
        /** The only status keys an operation may document. */
        allow?: string[];
        /** Status keys every operation must document. */
        require?: string[];
    };
    /** A JSON request body is an object (and so can grow fields compatibly). */
    requestBody?: "object";
    /** No name is shared between an operation's body fields, query parameters and path parameters. */
    inputNames?: "distinct";
    /** Schema keywords that may not be used, such as "allOf" or "not". */
    keywords?: {
        forbid: string[];
    };
    /** The only `x-` extensions that may be used. */
    extensions?: {
        allow: string[];
    };
    /** A regular expression every path matches. */
    paths?: {
        pattern: string;
    };
    custom?: LintRule[];
}
export interface LintSource {
    /** The file that defines the value at a JSON pointer. The rules that go by file need it. */
    fileOf?(pointer: string): string | undefined;
}
/** Checks a document against the rules given; an empty result means it follows all of them. */
export declare function lintOpenApiDocument(document: unknown, rules: LintRules, source?: LintSource): LintIssue[];
