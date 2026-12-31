/** One file of a split document: the name it is reported under, and its parsed contents. */
export interface JoinPart {
    file: string;
    document: unknown;
}
export interface JoinConflict {
    /** JSON pointer in the joined document. */
    path: string;
    message: string;
    /** The files that disagree, or the one file a problem is in. Empty when something is missing from all of them. */
    files: string[];
}
export interface JoinedDocument {
    document: Record<string, unknown>;
    /**
     * JSON pointer to the file that defined it, for every root key, tag, path, path-item key (an operation, say) and
     * component. Kept beside the document so that the document stays plain OpenAPI.
     */
    sources: Map<string, string>;
}
/** Every reason a set of files does not make one document, so that all of them can be fixed in one pass. */
export declare class JoinError extends Error {
    readonly conflicts: JoinConflict[];
    constructor(conflicts: JoinConflict[]);
}
/**
 * Joins the files of a document split by area into one document. Paths and components are merged; anything defined
 * twice must be defined the same way, and an operation may be defined once only.
 */
export declare function joinOpenApiDocuments(parts: JoinPart[]): JoinedDocument;
