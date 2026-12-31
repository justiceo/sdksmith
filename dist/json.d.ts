/** Structural equality of JSON values; the order of an object's keys does not count. */
export declare function jsonEqual(left: unknown, right: unknown): boolean;
/** Extends a JSON pointer by path segments, escaping each. */
export declare function pointerTo(base: string, ...segments: (string | number)[]): string;
/** The value a local JSON pointer ("#/components/schemas/Pet") names in a document, if there is one. */
export declare function resolvePointer(document: unknown, ref: string): unknown;
/** The longest prefix of a pointer that `sources` has an entry for: who defined the value the pointer is inside. */
export declare function sourceOf(sources: ReadonlyMap<string, string>, path: string): string | undefined;
/** Resolve local path item chains. Local siblings take precedence over referenced fields. */
export declare function listPathItems(document: Record<string, unknown>, section?: string, report?: (path: string, ref: string, message: string) => void): [string, Record<string, unknown>][];
type OpenApiKind = "paths" | "callbacks" | "pathItem" | "operation" | "contentOwner" | "media" | "encoding";
interface OpenApiNode {
    kind: OpenApiKind;
    value: Record<string, unknown>;
    path: string;
}
/** Walk structural OpenAPI fields only. Map entries may have arbitrary names, including x- headers. */
export declare function openApiNodes(document: Record<string, unknown>): Generator<OpenApiNode>;
/** Expand Media Type Objects before choosing media, inspecting inputs or pruning components. */
export declare function resolveMediaTypes(document: Record<string, unknown>, report?: (path: string, ref: string, message: string) => void): Record<string, unknown>;
export {};
