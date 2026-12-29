import type { RecordingContext } from "./cassette.js";

// The names Spectest gave them, which a server may already log or strip.
const contextHeaders: Record<keyof RecordingContext, string> = {
  caseId: "x-spectest-case-id",
  testName: "x-spectest-test-name",
  suiteName: "x-spectest-suite-name",
  mode: "x-spectest-recording-mode",
  missingRecordingBehavior: "x-spectest-missing-recording-behavior",
};

export const contextHeaderNames: ReadonlySet<string> = new Set(Object.values(contextHeaders));
