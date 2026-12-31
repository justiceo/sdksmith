// The names Spectest gave them, which a server may already log or strip.
const contextHeaders = {
    caseId: "x-spectest-case-id",
    testName: "x-spectest-test-name",
    suiteName: "x-spectest-suite-name",
    mode: "x-spectest-recording-mode",
    missingRecordingBehavior: "x-spectest-missing-recording-behavior",
};
export const contextHeaderNames = new Set(Object.values(contextHeaders));
/** The headers that tell the server's preload which test case a request belongs to. */
export function headersOfContext(context) {
    return Object.fromEntries(Object.entries(contextHeaders).map(([key, name]) => [
        name,
        // Header values are limited to Latin-1, and test names are not.
        encodeURIComponent(context[key] ?? ""),
    ]));
}
export function contextOfHeaders(header) {
    const read = (key) => {
        const value = header(contextHeaders[key]);
        try {
            return value ? decodeURIComponent(value) : undefined;
        }
        catch {
            return value;
        }
    };
    return {
        caseId: read("caseId"),
        testName: read("testName"),
        suiteName: read("suiteName"),
        mode: read("mode"),
        missingRecordingBehavior: read("missingRecordingBehavior"),
    };
}
