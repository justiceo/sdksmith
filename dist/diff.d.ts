export interface ApiChange {
    /** breaking: a client written against the old document can stop working. */
    level: "breaking" | "compatible";
    code: string;
    message: string;
    /** JSON pointer into the new document, or to where the thing was when it has been removed. */
    path: string;
}
/**
 * Lists what changed between two versions of an API, each change marked breaking or compatible. Schemas are compared
 * by structure through their `$ref`s, so renaming or inlining a component is not a change.
 */
export declare function diffOpenApiDocuments(before: unknown, after: unknown): ApiChange[];
