import type { NameMaps, ResolvedOptions } from "./core.js";
import { type ConversionDiagnostic } from "./diagnostics.js";
export declare function tagsOf(value: unknown): string[];
/** Emit enum constants before the schemas that reference them, including inline enums. */
export declare function enumDeclarations(document: Record<string, unknown>, names: NameMaps, options: ResolvedOptions, diagnostics: ConversionDiagnostic[]): string[];
