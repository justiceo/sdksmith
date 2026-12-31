import { randomUUID } from "node:crypto";
import { readPackageVersion } from "../version.js";
import { HttpRecordingCassette, } from "./cassette.js";
import { requestToSerialized, responseFromSerialized, responseToSerialized } from "./http.js";
import { createInterceptor } from "./interceptors.js";
import { DEFAULT_REDACTED_HEADERS } from "./redact.js";
/**
 * Records and replays the requests made through the returned `fetch`, and only
 * those: no global is patched.
 */
export async function recordedFetch(options) {
    const { fetch: send = (input, init) => fetch(input, init), meta, ...cassetteOptions } = options;
    if (options.mode === "off") {
        return { fetch: send, meta: { ...meta }, save: async () => undefined };
    }
    const cassette = new HttpRecordingCassette({ ...cassetteOptions, version: await readPackageVersion() });
    await cassette.load();
    cassette.meta = options.mode === "record" ? { ...cassette.meta, ...meta } : { ...meta, ...cassette.meta };
    return {
        meta: cassette.meta,
        save: () => cassette.save(),
        async fetch(input, init) {
            const request = new Request(input instanceof Request ? input.clone() : input, init);
            request.signal.throwIfAborted();
            const serialized = await requestToSerialized(request, randomUUID());
            const decision = cassette.decide(serialized);
            if (decision.action === "fail") {
                throw new Error(decision.error);
            }
            if (decision.action === "replay") {
                const response = responseFromSerialized(decision.response);
                Object.defineProperty(response, "url", { value: request.url });
                return response;
            }
            // Reading the request above used up a streamed body.
            const streamed = init?.body instanceof ReadableStream;
            const response = await send(input, streamed ? { ...init, body: Buffer.from(serialized.body || "", "base64") } : init);
            if (decision.action === "record") {
                cassette.record(serialized, await responseToSerialized(response));
            }
            return response;
        },
    };
}
/** Records and replays every request this process makes, until disposed. */
export async function useHttpRecordings(options) {
    const cassette = new HttpRecordingCassette({ ...options, version: await readPackageVersion() });
    await cassette.load();
    const interceptor = await createInterceptor(`sdksmith-recordings-${randomUUID()}`);
    const pending = new Map();
    interceptor.on("request", async ({ request, requestId, controller }) => {
        const serializedRequest = await requestToSerialized(request, requestId);
        const decision = cassette.decide(serializedRequest);
        if (decision.action === "replay" && decision.response) {
            controller.respondWith(responseFromSerialized(decision.response));
            return;
        }
        if (decision.action === "fail") {
            controller.errorWith(new Error(decision.error || "No matching HTTP recording"));
            return;
        }
        if (decision.action === "record") {
            pending.set(requestId, serializedRequest);
        }
    });
    interceptor.on("response", async ({ requestId, response }) => {
        const request = pending.get(requestId);
        if (!request) {
            return;
        }
        pending.delete(requestId);
        cassette.record(request, await responseToSerialized(response));
    });
    interceptor.apply();
    return {
        async dispose() {
            interceptor.dispose();
            await cassette.save();
        },
    };
}
export { DEFAULT_REDACTED_HEADERS };
