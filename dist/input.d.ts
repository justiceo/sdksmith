/**
 * How path parameters, query and JSON body merge into one flat input. Body fields keep their names; a parameter
 * whose name another location (or a nested "body") uses gets its location's prefix, as MCP tool arguments do.
 */
export interface InputPlan {
    params: string[];
    query: string[];
    rename: {
        params: Record<string, string>;
        query: Record<string, string>;
    };
    /** "spread": an object body's fields join the input; "nested": any other body is `input.body`. */
    body: "none" | "spread" | "nested";
    bodyOptional: boolean;
}
export declare function inputPlan(params: string[], query: string[], requestBody: unknown, components: Record<string, unknown>, mediaTypes: string[]): InputPlan;
/** The plan as the runtime needs it, or undefined when it is the default (no renames, object or no body). */
export declare function inputPlanLiteral(plan: InputPlan): Record<string, unknown> | undefined;
/** A TypeScript type for the flat, parsed input of `operationRef`. */
export declare function inputTypeExpression(plan: InputPlan, operationRef: string): string;
export declare function objectPropertyNames(schema: unknown, components: Record<string, unknown>, depth: number): Set<string> | undefined;
