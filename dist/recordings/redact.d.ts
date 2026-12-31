/** What to keep out of cassettes. Names are compared case-insensitively. */
export interface RecordingRedact {
    /** Header names, added to `DEFAULT_REDACTED_HEADERS`. */
    headers?: string[];
    /** Query parameter names, also inside URLs found in headers and bodies. */
    query?: string[];
    /** JSON (any depth), form and multipart field names. */
    fields?: string[];
    /**
     * Literal secrets, replaced wherever they occur. With a name→value map the
     * replacement is `REDACTED_<name>`. Unset and empty values are ignored, so
     * `process.env.X` can be passed as it is.
     */
    values?: Array<string | undefined> | Record<string, string | undefined>;
}
export declare const DEFAULT_REDACTED_HEADERS: string[];
/** Describes what is wrong with a `recordingRedact` value, if anything. */
export declare function findRedactProblem(redact: unknown): string | undefined;
export declare class Redactor {
    private readonly headers;
    private readonly query;
    private readonly fields;
    private readonly replacements;
    private readonly literalPattern?;
    private readonly fragments;
    private readonly queryPattern?;
    private readonly multipartPattern?;
    constructor(redact?: RecordingRedact);
    isRedactedHeader(name: string): boolean;
    /** Replaces the configured values, and the named query parameters of any URL in the text. */
    text(input: string): string;
    url(rawUrl: string): string;
    headerList(headers: [string, string][]): [string, string][];
    body(input: string, contentType?: string): string;
    private literals;
    /** Replaces every base64 run that has one of the values inside it. */
    private encoded;
}
