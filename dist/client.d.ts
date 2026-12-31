import type { ClientFunction } from "./client-index.js";
import type { ResolvedOptions } from "./core.js";
import type { ConversionDiagnostic } from "./diagnostics.js";
import type { OperationsResult } from "./operations.js";
export interface ClientFunctionsResult {
    lines: string[];
    /** Each operation's function, by the name it is exported under. */
    functions: ClientFunction[];
}
export declare function convertClientFunctions(operations: OperationsResult, shared: {
    options: ResolvedOptions;
    diagnostics: ConversionDiagnostic[];
}): ClientFunctionsResult;
