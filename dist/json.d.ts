/** Structural equality of JSON values; the order of an object's keys does not count. */
export declare function jsonEqual(left: unknown, right: unknown): boolean;
/** Extends a JSON pointer by path segments, escaping each. */
export declare function pointerTo(base: string, ...segments: (string | number)[]): string;
/** The value a local JSON pointer ("#/components/schemas/Pet") names in a document, if there is one. */
export declare function resolvePointer(document: unknown, ref: string): unknown;
/** The longest prefix of a pointer that `sources` has an entry for: who defined the value the pointer is inside. */
export declare function sourceOf(sources: ReadonlyMap<string, string>, path: string): string | undefined;
/** Each path of a document with its path item. A `$ref` there is refused, as the converter does: skipping it would hide its operations. */
export declare function listPathItems(document: Record<string, unknown>): [string, Record<string, unknown>][];
