import type { ConversionDiagnostic } from "./diagnostics.js";
type ObjectMap = Record<string, unknown>;
/** Visit schema positions only. Literal objects in examples, defaults and extensions can contain $ref too. */
export declare function visitSchemas(document: ObjectMap, visit: (schema: ObjectMap, path: string) => void): void;
export declare function hoistReferences(document: ObjectMap, diagnostics: ConversionDiagnostic[]): ObjectMap;
export {};
