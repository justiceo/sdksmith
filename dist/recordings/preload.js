import { AsyncLocalStorage } from "node:async_hooks";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { requestToSerialized, responseFromSerialized, responseToSerialized } from "./http.js";
import { createInterceptor } from "./interceptors.js";
import { contextOfHeaders } from "./protocol.js";
const storage = new AsyncLocalStorage();
const pending = new Map();
const decisions = new Map();
function send(message) {
    process.send?.(message);
}
let announced = false;
/**
 * Tells the runner that this process is the server under test. Wrappers such as
 * `npm run` load the preload as well, but never listen.
 */
function announce() {
    if (!announced) {
        announced = true;
        send({ type: "sdksmith:recording:ready" });
    }
}
function patchServerEmit(prototype) {
    const target = prototype;
    const originalEmit = target.emit;
    target.emit = function patchedEmit(...args) {
        const [event, request] = args;
        if (event === "listening") {
            announce();
        }
        if (event !== "request" || !request) {
            return originalEmit.apply(this, args);
        }
        const { headers } = request;
        const context = contextOfHeaders((name) => {
            const value = headers[name];
            return Array.isArray(value) ? value[0] : value;
        });
        return storage.run(context, () => originalEmit.apply(this, args));
    };
}
/** Covers servers that are not `http.Server`s, such as http2 ones. */
function patchListen(prototype) {
    const target = prototype;
    const originalListen = target.listen;
    target.listen = function patchedListen(...args) {
        announce();
        return originalListen.apply(this, args);
    };
}
function patchBunServe(bun) {
    const originalServe = bun.serve;
    const withContext = (handler) => {
        if (typeof handler !== "function") {
            return handler;
        }
        return function patchedHandler(request, ...args) {
            const context = contextOfHeaders((name) => request.headers.get(name) ?? undefined);
            return storage.run(context, () => handler.call(this, request, ...args));
        };
    };
    const mapValues = (record, map) => Object.fromEntries(Object.entries(record).map(([key, value]) => [key, map(value)]));
    const withRouteContext = (route) => {
        // A plain object has a handler per method; everything else is a handler, a static response or an HTML bundle.
        const byMethod = Object.getPrototypeOf(route ?? 0) === Object.prototype;
        return byMethod ? mapValues(route, withContext) : withContext(route);
    };
    bun.serve = (options) => {
        announce();
        const patched = Object.assign(Object.create(Object.getPrototypeOf(options)), options);
        if (options.fetch) {
            patched.fetch = withContext(options.fetch);
        }
        if (options.routes) {
            patched.routes = mapValues(options.routes, withRouteContext);
        }
        return originalServe.call(bun, patched);
    };
}
/**
 * Bun's `http.request` ignores the agent the interceptor works through, so these
 * calls cannot be recorded or replayed. They are reported instead of going unseen.
 */
function reportBunHttpCalls(module, protocol) {
    const target = module;
    for (const name of ["request", "get"]) {
        const original = target[name];
        target[name] = function reportedRequest(...args) {
            const [first, second] = args;
            const isUrl = typeof first === "string" || first instanceof URL;
            const options = ((isUrl ? second : first) ?? {});
            const host = options.hostname || options.host || "localhost";
            const port = options.port ? `:${options.port}` : "";
            const url = isUrl ? String(first) : `${options.protocol || protocol}//${host}${port}${options.path || "/"}`;
            send({
                type: "sdksmith:recording:unsupported",
                request: { method: options.method || "GET", url, headers: [], context: storage.getStore() },
            });
            return original.apply(this, args);
        };
    }
}
const bun = globalThis.Bun;
patchServerEmit(http.Server.prototype);
patchServerEmit(https.Server.prototype);
patchListen(net.Server.prototype);
if (bun) {
    patchBunServe(bun);
}
process.on("message", (message) => {
    if (message?.type !== "sdksmith:recording:decision") {
        return;
    }
    const resolve = decisions.get(message.requestId);
    decisions.delete(message.requestId);
    resolve?.(message);
});
const interceptor = await createInterceptor("sdksmith-recording-preload");
interceptor.on("request", async ({ request, requestId, controller }) => {
    if (typeof process.send !== "function") {
        controller.errorWith(new Error("sdksmith cannot record or replay this request: the process making it was not started by sdksmith directly"));
        return;
    }
    const serializedRequest = { ...(await requestToSerialized(request, requestId)), context: storage.getStore() };
    const decision = await new Promise((resolve) => {
        decisions.set(requestId, resolve);
        send({ type: "sdksmith:recording:request", requestId, request: serializedRequest });
    });
    if (decision.action === "replay" && decision.response) {
        controller.respondWith(responseFromSerialized(decision.response));
    }
    else if (decision.action === "fail") {
        controller.errorWith(new Error(decision.error ?? "No matching HTTP recording"));
    }
    else if (decision.action === "record") {
        pending.set(requestId, serializedRequest);
    }
});
interceptor.on("response", async ({ requestId, response }) => {
    const request = pending.get(requestId);
    if (request) {
        pending.delete(requestId);
        send({
            type: "sdksmith:recording:response",
            requestId,
            request,
            response: await responseToSerialized(response),
        });
    }
});
interceptor.apply();
if (bun) {
    reportBunHttpCalls(http, "http:");
    reportBunHttpCalls(https, "https:");
}
