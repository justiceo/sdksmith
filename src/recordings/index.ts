import { randomUUID } from "node:crypto";
import { readPackageVersion } from "../version.js";
import {
  HttpRecordingCassette,
  type MissingRecordingBehavior,
  type RecordingBehaviorOptions,
  type RecordingExhaustedBehavior,
  type RecordingMatch,
  type RecordingMatchRequest,
  type RecordingMode,
  type RecordingUrlExclusion,
  type SerializedHttpRequest,
} from "./cassette.js";
import { requestToSerialized, responseFromSerialized, responseToSerialized } from "./http.js";
import { createInterceptor } from "./interceptors.js";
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
export async function recordedFetch<Meta extends object = Record<string, unknown>>(
  options: RecordedFetchOptions<Meta>,
): Promise<RecordedFetch<Meta>> {
  const { fetch: send = (input, init) => fetch(input, init), meta, ...cassetteOptions } = options;
  if (options.mode === "off") {
    return { fetch: send, meta: { ...meta } as Meta, save: async () => undefined };
  }

  const cassette = new HttpRecordingCassette({ ...cassetteOptions, version: await readPackageVersion() });
  await cassette.load();
  cassette.meta = options.mode === "record" ? { ...cassette.meta, ...meta } : { ...meta, ...cassette.meta };

  return {
    meta: cassette.meta as Meta,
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
        const response = responseFromSerialized(decision.response!);
        Object.defineProperty(response, "url", { value: request.url });
        return response;
      }

      // Reading the request above used up a streamed body.
      const streamed = init?.body instanceof ReadableStream;
      const response = await send(
        input,
        streamed ? { ...init, body: Buffer.from(serialized.body || "", "base64") } : init,
      );
      if (decision.action === "record") {
        cassette.record(serialized, await responseToSerialized(response));
      }
      return response;
    },
  };
}

/** Records and replays every request this process makes, until disposed. */
export async function useHttpRecordings(options: UseHttpRecordingsOptions): Promise<{ dispose(): Promise<void> }> {
  const cassette = new HttpRecordingCassette({ ...options, version: await readPackageVersion() });
  await cassette.load();

  const interceptor = await createInterceptor(`sdksmith-recordings-${randomUUID()}`);
  const pending = new Map<string, SerializedHttpRequest>();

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

export type {
  MissingRecordingBehavior,
  RecordingBehaviorOptions,
  RecordingExhaustedBehavior,
  RecordingMatch,
  RecordingMatchRequest,
  RecordingMode,
  RecordingRedact,
  RecordingUrlExclusion,
};
export { DEFAULT_REDACTED_HEADERS };
