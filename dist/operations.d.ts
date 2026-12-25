import type { HttpMethod, SharedContext } from "./core.js";
import { type InputPlan } from "./input.js";
export interface OperationEntry {
    exportName: string;
    operationId: string;
    method: HttpMethod;
    pathKey: string;
    pathItem: Record<string, unknown>;
    operation: Record<string, unknown>;
    operationPath: string;
    /** Effective security requirements (the operation's, else the document's). */
    security: unknown[];
    /** Documented response status keys ("200", "4XX", "default"). */
    statuses: string[];
    /** Emitted query/path serialization metadata, when any parameter has explicit serialization. */
    serialization?: string;
    input: InputPlan;
}
export interface OperationsResult {
    lines: string[];
    exportNames: string[];
    entries: OperationEntry[];
}
export declare function convertOperations(documentObject: Record<string, unknown> | undefined, shared: SharedContext & {
    securityNames: Map<string, string>;
}): OperationsResult;
