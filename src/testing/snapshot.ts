import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { normalizeHeaders } from "../recordings/cassette.js";
import { type RecordingRedact, Redactor } from "../recordings/redact.js";
import type { TestResult } from "./types.js";

/** Writes what each case sent and received. Secrets are redacted as they are in recordings. */
export async function writeSnapshot(
  file: string,
  results: TestResult[],
  redact: RecordingRedact | undefined,
): Promise<void> {
  const redactor = new Redactor(redact);
  const headerRecord = (headers: Record<string, string>): Record<string, string> =>
    Object.fromEntries(redactor.headerList(normalizeHeaders(Object.entries(headers))));
  const body = (data: unknown): unknown => {
    if (data === undefined || data === null) {
      return data;
    }
    const text = typeof data === "string" ? data : JSON.stringify(data);
    const redacted = redactor.body(text, typeof data === "string" ? "text/plain" : "application/json");
    return typeof data === "string" ? redacted : JSON.parse(redacted);
  };
  const url = (text: string): string => {
    const origin = "http://localhost";
    const isRelative = !/^https?:/i.test(text);
    const redacted = redactor.url(new URL(text, origin).href);
    return isRelative ? redacted.replace(origin, "") : redacted;
  };
  const cases = results.map(({ status, request, response, error, ...result }) => ({
    name: result.testName,
    operationId: result.operationId,
    suiteName: result.suiteName,
    status: status === "passed" ? "pass" : result.timedOut ? "timeout" : status === "skipped" ? "skip" : "fail",
    latency: result.latency,
    ...(error && { error: redactor.text(error) }),
    ...(request && {
      request: {
        method: request.method,
        url: url(request.url),
        headers: headerRecord(request.headers),
        body: body(request.data),
      },
    }),
    ...(response && {
      response: { status: response.status, headers: headerRecord(response.headers), data: body(response.data) },
    }),
  }));
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify({ lastUpdate: new Date().toISOString(), cases }, null, 2)}\n`, "utf8");
}
