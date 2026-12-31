import { type ConvertOpenApiToZodOptions } from "../core.js";
import type { ConversionDiagnostic } from "../diagnostics.js";
type ObjectMap = Record<string, unknown>;
/** The generator's options that also choose what is tested. */
export type OperationSelection = Pick<ConvertOpenApiToZodOptions, "includeInternal" | "includeDeprecated" | "includeTags" | "excludeTags" | "operationIds" | "onlyMcp">;
export interface ApiOperation {
    /** The operationId, or a name made from the method and path. */
    id: string;
    /** As it is sent: standard methods are upper case. */
    method: string;
    /** The path template. */
    path: string;
    /** JSON pointer to the operation. */
    pointer: string;
    operation: ObjectMap;
    /** The path item's parameters with the operation's own over them, resolved. */
    parameters: ObjectMap[];
    requestBody?: ObjectMap;
    responses: Record<string, ObjectMap>;
    tags: string[];
    /** Whether the selection includes it. Others may still run, for a selected one that depends on them. */
    selected: boolean;
    /** Why no case can be made for it. */
    problem?: string;
}
export interface ApiDocument {
    root: ObjectMap;
    operations: ApiOperation[];
    securitySchemes: ObjectMap;
    /** Whether the selection leaves any operation out. */
    narrowed: boolean;
}
/** What the document gives, or why a case cannot be made from it. Neither when the document is silent. */
export interface Found<T> {
    value?: T;
    problem?: string;
}
/** Reads a document the way the generator does, and lists the operations a run may use. */
export declare function readApiDocument(input: unknown, selection: OperationSelection, diagnostics: ConversionDiagnostic[]): ApiDocument;
/** Follows a chain of Reference Objects. */
export declare function dereference(root: ObjectMap, value: unknown): Found<ObjectMap>;
/** The operation a request reaches: of several templates that match, the one with the most literal segments. */
export declare function matchOperation(operations: ApiOperation[], method: string, pathname: string, prefixOf: (operation: ApiOperation) => string): ApiOperation | undefined;
export declare function slug(text: string): string;
export {};
