import type { ConvertContext } from "./core.js";
export declare function applyCel(expression: string, schema: Record<string, unknown> | undefined, context: ConvertContext, predicateExpression: (schema: unknown) => string): string;
