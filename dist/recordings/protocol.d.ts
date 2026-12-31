import type { RecordingContext, RecordingDecision, SerializedHttpRequest, SerializedHttpResponse } from "./cassette.js";
/** What the server under test tells the runner, over the IPC channel its preload finds. */
export type PreloadMessage = {
    type: "sdksmith:recording:ready";
} | {
    type: "sdksmith:recording:unsupported";
    request: SerializedHttpRequest;
} | {
    type: "sdksmith:recording:request";
    requestId: string;
    request: SerializedHttpRequest;
} | {
    type: "sdksmith:recording:response";
    requestId: string;
    request: SerializedHttpRequest;
    response: SerializedHttpResponse;
};
export type RunnerMessage = {
    type: "sdksmith:recording:decision";
    requestId: string;
} & RecordingDecision;
export declare const contextHeaderNames: ReadonlySet<string>;
/** The headers that tell the server's preload which test case a request belongs to. */
export declare function headersOfContext(context: RecordingContext): Record<string, string>;
export declare function contextOfHeaders(header: (name: string) => string | undefined): RecordingContext;
