import { type ResolvedOptions } from "./core.js";
import { type ConversionDiagnostic } from "./diagnostics.js";
/** Keeps the selected operations, then drops the components none of them reaches. */
export declare function filterDocument(document: Record<string, unknown>, options: ResolvedOptions, diagnostics: ConversionDiagnostic[]): Record<string, unknown>;
