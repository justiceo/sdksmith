import { type ResolvedOptions } from "./core.js";
import { type ConversionDiagnostic } from "./diagnostics.js";
/** Keeps the selected operations, then drops the components none of them reaches. */
export declare function filterDocument(document: Record<string, unknown>, options: ResolvedOptions, diagnostics: ConversionDiagnostic[]): Record<string, unknown>;
/** Including a tag includes the tags below it. */
export declare function withChildTags(document: Record<string, unknown>, options: ResolvedOptions): ResolvedOptions;
export declare function hasOperationFilter(options: ResolvedOptions): boolean;
export declare function keepOperation(document: Record<string, unknown>, pathItem: Record<string, unknown>, operation: Record<string, unknown>, options: ResolvedOptions): boolean;
/** Produce the public document before resolving references so private definitions cannot be hoisted. */
export declare function publicDocument(input: Record<string, unknown>): Record<string, unknown>;
