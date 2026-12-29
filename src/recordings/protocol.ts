import type { RecordingContext, RecordingDecision, SerializedHttpRequest, SerializedHttpResponse } from "./cassette.js";

/** What the server under test tells the runner, over the IPC channel its preload finds. */
export type PreloadMessage =
  | { type: "sdksmith:recording:ready" }
  | { type: "sdksmith:recording:unsupported"; request: SerializedHttpRequest }
  | { type: "sdksmith:recording:request"; requestId: string; request: SerializedHttpRequest }
  | {
      type: "sdksmith:recording:response";
      requestId: string;
      request: SerializedHttpRequest;
      response: SerializedHttpResponse;
    };

export type RunnerMessage = { type: "sdksmith:recording:decision"; requestId: string } & RecordingDecision;

// The names Spectest gave them, which a server may already log or strip.
const contextHeaders: Record<keyof RecordingContext, string> = {
  caseId: "x-spectest-case-id",
  testName: "x-spectest-test-name",
  suiteName: "x-spectest-suite-name",
  mode: "x-spectest-recording-mode",
  missingRecordingBehavior: "x-spectest-missing-recording-behavior",
};

export const contextHeaderNames: ReadonlySet<string> = new Set(Object.values(contextHeaders));

/** The headers that tell the server's preload which test case a request belongs to. */
export function headersOfContext(context: RecordingContext): Record<string, string> {
  return Object.fromEntries(
    Object.entries(contextHeaders).map(([key, name]) => [
      name,
      // Header values are limited to Latin-1, and test names are not.
      encodeURIComponent(context[key as keyof RecordingContext] ?? ""),
    ]),
  );
}

export function contextOfHeaders(header: (name: string) => string | undefined): RecordingContext {
  const read = (key: keyof RecordingContext): string | undefined => {
    const value = header(contextHeaders[key]);
    try {
      return value ? decodeURIComponent(value) : undefined;
    } catch {
      return value;
    }
  };
  return {
    caseId: read("caseId"),
    testName: read("testName"),
    suiteName: read("suiteName"),
    mode: read("mode") as RecordingContext["mode"],
    missingRecordingBehavior: read("missingRecordingBehavior") as RecordingContext["missingRecordingBehavior"],
  };
}
