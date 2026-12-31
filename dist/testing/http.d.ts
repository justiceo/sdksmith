import type { AuthMutation, OutgoingRequest, ReceivedResponse } from "./types.js";
/** Takes one Request, as a generated `server.fetch` does. */
export type RequestHandler = (request: Request) => Response | Promise<Response>;
export interface SendOptions {
    /** Answers in this process; the network does without it. */
    handler?: RequestHandler;
    baseUrl: string;
    /** Milliseconds, for the response and its body. */
    timeout: number;
    redirect?: RequestInit["redirect"];
    signal?: AbortSignal;
}
export declare class TimeoutError extends Error {
    constructor(milliseconds: number);
}
export interface SentResponse {
    response: ReceivedResponse;
    /** Where it came from, after any redirects. */
    url: string;
}
export declare function send(outgoing: OutgoingRequest, options: SendOptions): Promise<SentResponse>;
/** An endpoint under the base URL, whose own path is a prefix, or an absolute URL. */
export declare function resolveUrl(endpoint: string, baseUrl: string): string;
export declare function mediaTypeOf(headers: Headers): string | undefined;
export declare function applyMutation(request: OutgoingRequest, mutation: AuthMutation): void;
/** The cookies the server has set during a run. */
export declare class CookieJar {
    private readonly cookies;
    store(headers: Headers): void;
    get header(): string | undefined;
}
