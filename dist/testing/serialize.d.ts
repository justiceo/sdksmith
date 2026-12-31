type Parameter = Record<string, unknown>;
export interface SerializedParameters {
    /** The path template, with the parameters that have a value filled in. */
    path: string;
    /** `name=value` pairs, already encoded. */
    query: string[];
    headers: Record<string, string>;
    cookies: string[];
}
/** A value as it appears inside a URL or a header. */
export declare function wireValue(value: unknown): string;
/** Adds one parameter to the request. Returns why not, for a style that is not supported. */
export declare function serializeParameter(parameter: Parameter, value: unknown, request: SerializedParameters): string | undefined;
export declare function withQuery(url: string, query: string[]): string;
export {};
