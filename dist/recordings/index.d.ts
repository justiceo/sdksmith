import { type MissingRecordingBehavior, type RecordingBehaviorOptions, type RecordingExhaustedBehavior, type RecordingMatch, type RecordingMatchRequest, type RecordingMode, type RecordingUrlExclusion } from "./cassette.js";
import { DEFAULT_REDACTED_HEADERS, type RecordingRedact } from "./redact.js";
export interface UseHttpRecordingsOptions extends RecordingBehaviorOptions {
    file: string;
    mode: RecordingMode;
}
/** The part of `fetch` a program with its own HTTP boundary has to provide. */
export type FetchFunction = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
export interface RecordedFetchOptions<Meta extends object = Record<string, unknown>> extends RecordingBehaviorOptions {
    file: string;
    mode: RecordingMode;
    /** Sends the real requests. Default: the global `fetch`. */
    fetch?: FetchFunction;
    /** Data to store in the cassette when recording, such as a start time or a random seed. */
    meta?: Meta;
}
export interface RecordedFetch<Meta extends object = Record<string, unknown>> {
    fetch: FetchFunction;
    /** What the cassette holds when replaying, else the `meta` option. `save` writes changes to it. */
    meta: Meta;
    /** Writes the cassette, unless this is a replay that recorded nothing. */
    save(): Promise<void>;
}
/**
 * Records and replays the requests made through the returned `fetch`, and only
 * those: no global is patched.
 */
export declare function recordedFetch<Meta extends object = Record<string, unknown>>(options: RecordedFetchOptions<Meta>): Promise<RecordedFetch<Meta>>;
/** Records and replays every request this process makes, until disposed. */
export declare function useHttpRecordings(options: UseHttpRecordingsOptions): Promise<{
    dispose(): Promise<void>;
}>;
export type { MissingRecordingBehavior, RecordingBehaviorOptions, RecordingExhaustedBehavior, RecordingMatch, RecordingMatchRequest, RecordingMode, RecordingRedact, RecordingUrlExclusion, };
export { DEFAULT_REDACTED_HEADERS };
