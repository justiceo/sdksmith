import { asRecord } from "../emit.js";
import { addCookie, setQuery } from "./runtime-values.js";
import { wireValue } from "./serialize.js";
export class TimeoutError extends Error {
    constructor(milliseconds) {
        super(`no complete response within ${milliseconds}ms`);
        this.name = "TimeoutError";
    }
}
const maximumRedirects = 20;
/** The headers that say nothing about who sent them. */
const anonymousHeaders = ["accept", "accept-language", "content-language", "content-type", "user-agent"];
export async function send(outgoing, options) {
    const { handler, timeout, redirect, signal } = options;
    const controller = new AbortController();
    const cancel = () => controller.abort(signal?.reason);
    const timer = setTimeout(() => controller.abort(new TimeoutError(timeout)), timeout);
    signal?.addEventListener("abort", cancel, { once: true });
    // A handler given by the caller may not look at the signal of its request.
    const aborted = new Promise((_resolve, reject) => {
        controller.signal.addEventListener("abort", () => reject(controller.signal.reason), { once: true });
    });
    aborted.catch(() => undefined);
    try {
        signal?.throwIfAborted();
        const url = resolveUrl(outgoing.url, options.baseUrl);
        const init = { ...encodeBody(outgoing), method: outgoing.method, redirect, signal: controller.signal };
        const sending = handler
            ? Promise.resolve(handler(new Request(url, init))).then((response) => ({ response, url }))
            : fetchFollowing(url, init);
        const answer = await Promise.race([sending, aborted]);
        return { response: await Promise.race([read(answer.response), aborted]), url: answer.url };
    }
    catch (error) {
        throw controller.signal.aborted ? controller.signal.reason : describeNetworkError(error);
    }
    finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", cancel);
    }
}
/**
 * Follows redirects as `fetch` does, but gives another origin none of the case's own headers: `fetch` drops only the
 * standard ones, and would hand over an API key.
 */
async function fetchFollowing(start, { redirect = "follow", ...rest }) {
    let url = start;
    let init = rest;
    for (let count = 0; count <= maximumRedirects; count++) {
        const response = await fetch(url, { ...init, redirect: redirect === "follow" ? "manual" : redirect });
        const location = response.headers.get("location");
        if (redirect !== "follow" || location === null || ![301, 302, 303, 307, 308].includes(response.status)) {
            return { response, url };
        }
        await response.body?.cancel();
        const target = new URL(location, url);
        init = redirected(init, response.status, target.origin === new URL(url).origin);
        url = target.href;
    }
    throw new Error(`more than ${maximumRedirects} redirects`);
}
function redirected(init, status, isSameOrigin) {
    const headers = new Headers(init.headers);
    if (!isSameOrigin) {
        for (const name of init.headers.keys()) {
            if (!anonymousHeaders.includes(name)) {
                headers.delete(name);
            }
        }
    }
    const { method } = init;
    const becomesGet = status === 303 ? method !== "GET" && method !== "HEAD" : status <= 302 && method === "POST";
    if (!becomesGet) {
        return { ...init, headers };
    }
    headers.delete("content-type");
    return { ...init, headers, method: "GET", body: undefined };
}
async function read(response) {
    const { status, headers } = response;
    if (mediaTypeOf(headers) === "text/event-stream") {
        await response.body?.cancel();
        throw new Error(`the ${status} response is an event stream, which cannot be checked`);
    }
    const text = await response.text();
    let data = text === "" ? null : text;
    try {
        data = text === "" ? null : JSON.parse(text);
    }
    catch {
        // It stays text, which a schema or an expected body then rejects.
    }
    return { status, headers, data };
}
// fetch says only "fetch failed", and keeps the reason in the cause.
function describeNetworkError(error) {
    const cause = asRecord(error.cause);
    const detail = cause?.code ?? cause?.message;
    return typeof detail === "string" ? new Error(`${error.message}: ${detail}`, { cause: error }) : error;
}
function encodeBody({ data, headers: given }) {
    const headers = new Headers(given);
    if (data === undefined) {
        return { headers };
    }
    const isRaw = typeof data === "string" ||
        [Blob, FormData, URLSearchParams, ReadableStream, ArrayBuffer].some((type) => data instanceof type) ||
        ArrayBuffer.isView(data);
    if (isRaw) {
        return { body: data, headers };
    }
    const fields = asRecord(data);
    if (fields && headers.get("content-type")?.startsWith("application/x-www-form-urlencoded")) {
        const pairs = Object.entries(fields).flatMap(([name, value]) => [value].flat().map((item) => [name, wireValue(item)]));
        return { body: new URLSearchParams(pairs).toString(), headers };
    }
    if (!headers.has("content-type")) {
        headers.set("content-type", "application/json");
    }
    return { body: JSON.stringify(data), headers };
}
/** An endpoint under the base URL, whose own path is a prefix, or an absolute URL. */
export function resolveUrl(endpoint, baseUrl) {
    if (/^https?:\/\//i.test(endpoint)) {
        return endpoint;
    }
    return `${baseUrl.replace(/\/+$/, "")}/${endpoint.replace(/^\/+/, "")}`;
}
export function mediaTypeOf(headers) {
    const [type] = (headers.get("content-type") ?? "").split(";");
    return type.trim().toLowerCase() || undefined;
}
export function applyMutation(request, mutation) {
    Object.assign(request.headers, mutation.headers);
    for (const [name, value] of Object.entries(mutation.query ?? {})) {
        request.url = setQuery(request.url, name, value);
    }
    for (const [name, value] of Object.entries(mutation.cookies ?? {})) {
        addCookie(request.headers, `${name}=${value}`);
    }
}
/** The cookies the server has set during a run. */
export class CookieJar {
    cookies = new Map();
    store(headers) {
        for (const cookie of headers.getSetCookie()) {
            const [pair, ...attributes] = cookie.split(";");
            const [name, ...value] = pair.trim().split("=");
            const isExpired = attributes.some((attribute) => {
                const [key, setting = ""] = attribute.trim().split("=");
                const lifetime = /^max-age$/i.test(key)
                    ? Number(setting)
                    : /^expires$/i.test(key)
                        ? Date.parse(setting) - Date.now()
                        : Number.NaN;
                // An attribute that cannot be read is ignored, as a browser does.
                return !Number.isNaN(lifetime) && lifetime <= 0;
            });
            if (isExpired) {
                this.cookies.delete(name);
            }
            else {
                this.cookies.set(name, value.join("="));
            }
        }
    }
    get header() {
        return this.cookies.size === 0
            ? undefined
            : [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; ");
    }
}
