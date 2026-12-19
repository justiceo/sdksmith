import type { ResolvedOptions } from "./core.js";
import { type ConversionDiagnostic } from "./diagnostics.js";
import type { OperationsResult } from "./operations.js";
export interface McpFunctionsResult {
    lines: string[];
    /** Operation exports the tools reference (operations without a JSON body are skipped). */
    exportNames: string[];
}
export declare function convertMcpFunctions(operations: OperationsResult, documentObject: Record<string, unknown> | undefined, shared: {
    options: ResolvedOptions;
    diagnostics: ConversionDiagnostic[];
}): McpFunctionsResult;
/** Whether x-mcp gives an operation a tool, without reporting malformed values (convertMcpFunctions reports them). */
export declare function operationMcpEnabled(documentObject: Record<string, unknown>, pathItem: Record<string, unknown>, operation: Record<string, unknown>): boolean;
export declare function mcpWorkerLines(mcpModule: string): string[];
