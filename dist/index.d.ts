import { type ConvertOpenApiToZodOptions } from "./core.js";
import { type ConversionDiagnostic } from "./diagnostics.js";
export { defineConfig, type SdksmithConfig } from "./config.js";
export type { ConvertOpenApiToZodOptions, CustomFormat } from "./core.js";
export type { ConversionDiagnostic } from "./diagnostics.js";
export { type ApiChange, diffOpenApiDocuments } from "./diff.js";
export { type JoinConflict, type JoinedDocument, JoinError, type JoinPart, joinOpenApiDocuments } from "./join.js";
export { type LintContext, type LintIssue, type LintOperation, type LintReport, type LintRule, type LintRules, type LintSource, lintOpenApiDocument, } from "./lint.js";
export interface GeneratedOutput {
    path: string;
    contents: string;
}
export interface ConversionResult {
    outputs: GeneratedOutput[];
    diagnostics: ConversionDiagnostic[];
}
export declare function convertOpenApiToZod(document: unknown, options?: ConvertOpenApiToZodOptions): ConversionResult;
