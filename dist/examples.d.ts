import type { SharedContext } from "./core.js";
import type { OperationEntry } from "./operations.js";
export interface OperationExamples {
    request: Record<string, unknown>;
    responses: Record<string, {
        body?: unknown;
        headers?: Record<string, unknown>;
    }>;
}
type SchemaContext = Pick<SharedContext, "schemas">;
type ExampleContext = SchemaContext & Pick<SharedContext, "components" | "options">;
export declare function operationExamples(entry: OperationEntry, context: ExampleContext): OperationExamples;
/** A value made up from a schema, preferring the examples and defaults inside it. */
export declare function schemaExample(schema: unknown, context: SchemaContext): unknown;
export {};
