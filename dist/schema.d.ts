import { type ConvertContext, type SchemaMap } from "./core.js";
export declare function convertSchema(schema: unknown, context: ConvertContext): string;
/** Whether the converted schema fills in a default. One that is not emitted, as it does not fit, does not count. */
export declare function schemaHasDefault(schema: unknown, context: ConvertContext): boolean;
export declare function findCycleEdges(schemas: SchemaMap): Set<string>;
export declare function componentHasCycle(componentName: string, cycles: Set<string>): boolean;
