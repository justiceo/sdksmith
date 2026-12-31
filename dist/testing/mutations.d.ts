import type { SchemaValidator } from "./schema.js";
type ObjectMap = Record<string, unknown>;
/** An invalid variant of a valid value. */
export interface Mutation {
    /** Names the field and the constraint it breaks, for the case's ID. */
    key: string;
    value: unknown;
}
/** Breaks one constraint of one top-level property at a time. */
export declare function mutateBody(schema: unknown, seed: ObjectMap, validator: SchemaValidator, fields?: string[]): Mutation[];
/** Like `mutateBody`, for a query or cookie parameter, whose value reaches the server as text. */
export declare function mutateParameter(name: string, schema: unknown, seed: unknown, validator: SchemaValidator): Mutation[];
export {};
