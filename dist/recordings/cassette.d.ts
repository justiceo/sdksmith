import { type RecordingRedact } from "./redact.js";
export type RecordingMode = "off" | "replay" | "record";
export type MissingRecordingBehavior = "fail" | "record" | "bypass";
export type RecordingExhaustedBehavior = "last" | "fail";
/** The options shared by the CLI config, `useHttpRecordings` and `recordedFetch`. */
export interface RecordingBehaviorOptions {
    /** What to do when replay finds no entry for a request. Default: `fail`. */
    missingRecordingBehavior?: MissingRecordingBehavior;
    /** What to do when a request is repeated more often than it was recorded. Default: `last`. */
    recordingExhaustedBehavior?: RecordingExhaustedBehavior;
    /** URLs that bypass the cassette. */
    recordingExcludeUrls?: RecordingUrlExclusion[];
    /** What to keep out of the cassette, on top of the default headers. */
    recordingRedact?: RecordingRedact;
    /** Header names that take no part in matching; `*` ignores them all. */
    recordingIgnoreHeaders?: string[];
    /** Removes volatile parts from a request before it is compared. */
    recordingMatch?: RecordingMatch;
}
export interface RecordingOptions extends RecordingBehaviorOptions {
    file: string;
    mode: RecordingMode;
}
/** A redacted request, as `recordingMatch` receives it. */
export interface RecordingMatchRequest {
    method: string;
    url: string;
    /** Lower-case names. Redacted and ignored headers are absent. */
    headers: Record<string, string>;
    /** The parsed value for JSON, the text for other text, base64 for binary. */
    body?: unknown;
}
/**
 * Change the request in place, or return another one. It is applied to recorded
 * and live requests alike, and never changes what is sent or stored.
 */
export type RecordingMatch = (request: RecordingMatchRequest) => RecordingMatchRequest | void;
export interface RecordingContext {
    caseId?: string;
    testName?: string;
    suiteName?: string;
    mode?: RecordingMode;
    missingRecordingBehavior?: MissingRecordingBehavior;
}
export interface SerializedHttpRequest {
    id?: string;
    method: string;
    url: string;
    headers: [string, string][];
    body?: string | null;
    context?: RecordingContext;
}
export type RecordingUrlExclusion = string | RegExp | ((url: URL, request: SerializedHttpRequest) => boolean);
export interface SerializedHttpResponse {
    status: number;
    statusText?: string;
    headers: [string, string][];
    body?: string | null;
}
/** A body in its most readable lossless form; empty bodies are left out. */
type CassetteBody = {
    json: unknown;
} | {
    text: string;
} | {
    base64: string;
};
export interface CassetteEntry {
    request: {
        method: string;
        url: string;
        headers: [string, string][];
        body?: CassetteBody;
    };
    response: {
        status: number;
        statusText: string;
        headers: [string, string][];
        body?: CassetteBody;
    };
    timings: {
        recordedAt: string;
    };
    test?: {
        caseId?: string;
        name?: string;
        suiteName?: string;
    };
}
export interface RecordingDecision {
    action: "replay" | "record" | "bypass" | "fail";
    response?: SerializedHttpResponse;
    error?: string;
}
export declare function normalizeHeaders(headers: [string, string][]): [string, string][];
export declare class HttpRecordingCassette {
    private readonly file;
    private readonly mode;
    private readonly missingRecordingBehavior;
    private readonly recordingExhaustedBehavior;
    private readonly recordingExcludeUrls;
    private readonly redactor;
    private readonly ignoredHeaders;
    private readonly match?;
    private readonly version;
    private createdAt;
    private loaded;
    private readonly recorded;
    private readonly replayed;
    private readonly orders;
    private nextOrder;
    /** Free-form data kept in the file next to the entries. */
    meta?: Record<string, unknown>;
    constructor(options: RecordingOptions & {
        version?: string;
    });
    load(): Promise<void>;
    /** Whether a request is meant to be recorded or replayed at all. */
    covers(request: SerializedHttpRequest): boolean;
    decide(request: SerializedHttpRequest): RecordingDecision;
    record(request: SerializedHttpRequest, response: SerializedHttpResponse): void;
    /** Writes the file, unless this is a replay that recorded nothing. */
    save(): Promise<void>;
    private recordDecision;
    /** Redacts a request and derives its key. Recorded and live requests both go through here. */
    private prepareRequest;
    private toKeyedEntry;
    private isExcluded;
}
export {};
