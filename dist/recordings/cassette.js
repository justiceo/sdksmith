import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import { contextHeaderNames } from "./protocol.js";
import { Redactor } from "./redact.js";
const fixedBoundary = "sdksmith-boundary";
const boundaryPattern = /(;\s*boundary=)(?:"([^"]+)"|([^\s;]+))/i;
const HOP_BY_HOP_HEADERS = new Set(["connection", "keep-alive", "transfer-encoding", "content-length"]);
function sha256(input) {
    return createHash("sha256").update(input).digest("hex");
}
function canonicalUrl(rawUrl) {
    const url = new URL(rawUrl);
    url.hash = "";
    url.hostname = url.hostname.toLowerCase();
    url.searchParams.sort();
    return url.toString();
}
function headerValue(headers, name) {
    return headers.find(([candidate]) => candidate.toLowerCase() === name)?.[1];
}
export function normalizeHeaders(headers) {
    return headers
        .filter(([name]) => {
        const normalized = name.toLowerCase();
        return !HOP_BY_HOP_HEADERS.has(normalized) && !contextHeaderNames.has(normalized);
    })
        .map(([name, value]) => [name.toLowerCase(), value])
        .sort(([aName, aValue], [bName, bValue]) => {
        const byName = aName.localeCompare(bName);
        return byName || aValue.localeCompare(bValue);
    });
}
const DECODERS = {
    gzip: zlib.gunzipSync,
    "x-gzip": zlib.gunzipSync,
    deflate: zlib.inflateSync,
    br: zlib.brotliDecompressSync,
    zstd: zlib.zstdDecompressSync,
};
/**
 * `fetch` hands over decoded bodies and leaves the content-encoding header in
 * place; `http` hands over the raw bytes. Decoding lets redaction see both.
 */
function decodeContent(bytes, headers) {
    const encodings = (headerValue(headers, "content-encoding") || "")
        .split(",")
        .map((name) => name.trim().toLowerCase());
    if (bytes.length === 0 || decodeUtf8(bytes) !== undefined) {
        return bytes;
    }
    try {
        return encodings.reduceRight((decoded, encoding) => DECODERS[encoding]?.(decoded) ?? decoded, bytes);
    }
    catch {
        return bytes;
    }
}
function decodeUtf8(bytes) {
    // biome-ignore lint/style/useNamingConvention: the name TextDecoder gives its option
    const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
    let text;
    try {
        text = decoder.decode(bytes);
    }
    catch {
        // Binary content.
        return undefined;
    }
    return text.includes("\0") ? undefined : text;
}
function parseJson(text) {
    try {
        return JSON.parse(text);
    }
    catch {
        // Not JSON after all.
        return undefined;
    }
}
/** Whether parsing and printing the text keeps every number as it was. */
function keepsNumbers(json) {
    const withoutStrings = json.replace(/"(?:[^"\\]|\\.)*"/g, '""');
    return (withoutStrings.match(/-?\d[\d.eE+-]*/g) || []).every((literal) => String(Number(literal)) === literal);
}
/** Gives a multipart request a fixed boundary: each new `Request` makes up another, which would never match. */
function withFixedBoundary(request) {
    const contentType = headerValue(request.headers, "content-type") ?? "";
    const parameter = /^multipart\//i.test(contentType) ? boundaryPattern.exec(contentType) : null;
    const boundary = parameter?.[2] ?? parameter?.[3];
    if (boundary === undefined) {
        return request;
    }
    const body = Buffer.from(request.body ?? "", "base64").toString("latin1");
    return {
        ...request,
        headers: request.headers.map(([name, value]) => [
            name,
            name.toLowerCase() === "content-type" ? value.replace(boundaryPattern, `$1${fixedBoundary}`) : value,
        ]),
        body: Buffer.from(body.replaceAll(`--${boundary}`, `--${fixedBoundary}`), "latin1").toString("base64"),
    };
}
function toCassetteBody(base64, headers, redactor) {
    const bytes = decodeContent(Buffer.from(base64 || "", "base64"), headers);
    if (bytes.length === 0) {
        return undefined;
    }
    const contentType = headerValue(headers, "content-type");
    const text = decodeUtf8(bytes);
    if (text === undefined) {
        const redacted = redactor.body(bytes.toString("latin1"), contentType);
        return { base64: Buffer.from(redacted, "latin1").toString("base64") };
    }
    const redacted = redactor.body(text, contentType);
    if (/^\s*[[{]/.test(redacted) || /[/+]json/i.test(contentType || "")) {
        const json = parseJson(redacted);
        if (json !== undefined && keepsNumbers(redacted)) {
            return { json };
        }
    }
    return { text: redacted };
}
function bodyToBase64(body) {
    if (!body) {
        return "";
    }
    if ("json" in body) {
        return Buffer.from(JSON.stringify(body.json), "utf8").toString("base64");
    }
    if ("text" in body) {
        return Buffer.from(body.text, "utf8").toString("base64");
    }
    return body.base64 || "";
}
/** Sorts object keys at every depth, so that equal values print the same. */
function canonicalJson(value) {
    return JSON.stringify(value, (_key, item) => item && typeof item === "object" && !Array.isArray(item)
        ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
        : item);
}
function serializeResponse(entry) {
    return {
        status: entry.response.status,
        statusText: entry.response.statusText,
        headers: entry.response.headers,
        body: bodyToBase64(entry.response.body),
    };
}
function sameCase(entry, caseId) {
    return (entry.test?.caseId || undefined) === (caseId || undefined);
}
export class HttpRecordingCassette {
    file;
    mode;
    missingRecordingBehavior;
    recordingExhaustedBehavior;
    recordingExcludeUrls;
    redactor;
    ignoredHeaders;
    match;
    version;
    createdAt = new Date().toISOString();
    loaded = [];
    recorded = [];
    replayed = new Map();
    orders = new Map();
    nextOrder = 0;
    /** Free-form data kept in the file next to the entries. */
    meta;
    constructor(options) {
        this.file = path.resolve(options.file);
        this.mode = options.mode;
        this.missingRecordingBehavior = options.missingRecordingBehavior || "fail";
        this.recordingExhaustedBehavior = options.recordingExhaustedBehavior || "last";
        this.recordingExcludeUrls = options.recordingExcludeUrls || [];
        this.redactor = new Redactor(options.recordingRedact);
        this.ignoredHeaders = new Set((options.recordingIgnoreHeaders || []).map((name) => name.toLowerCase()));
        this.match = options.recordingMatch;
        this.version = options.version ?? "unknown";
    }
    async load() {
        this.loaded = [];
        if (!existsSync(this.file)) {
            return;
        }
        const parsed = JSON.parse(await readFile(this.file, "utf8"));
        if (parsed.schemaVersion > 2) {
            throw new Error(`${this.file} has cassette schema version ${parsed.schemaVersion}, which this version of sdksmith cannot read`);
        }
        this.createdAt = parsed.createdAt || this.createdAt;
        this.meta = parsed.meta;
        this.loaded = (Array.isArray(parsed.entries) ? parsed.entries : []).map((entry) => this.toKeyedEntry({ ...entry.request, body: bodyToBase64(entry.request.body) }, serializeResponse(entry), entry.timings, entry.test));
    }
    /** Whether a request is meant to be recorded or replayed at all. */
    covers(request) {
        return (request.context?.mode || this.mode) !== "off" && !this.isExcluded(request);
    }
    decide(request) {
        const mode = request.context?.mode || this.mode;
        const missingRecordingBehavior = request.context?.missingRecordingBehavior || this.missingRecordingBehavior;
        if (!this.covers(request)) {
            return { action: "bypass" };
        }
        if (mode === "record") {
            return this.recordDecision(request);
        }
        const { key, stored } = this.prepareRequest(request);
        const caseId = request.context?.caseId;
        let candidates = this.loaded.filter((candidate) => candidate.key === key);
        if (candidates.length === 0 && missingRecordingBehavior !== "record") {
            candidates = this.recorded.filter((candidate) => candidate.key === key);
        }
        // Test cases run concurrently, so each one replays its own sequence. Requests
        // that moved to another case (a cached login, say) use whatever was recorded.
        const own = candidates.filter(({ entry }) => sameCase(entry, caseId));
        const sequence = own.length > 0 ? own : candidates;
        if (sequence.length > 0) {
            const cursor = `${key} ${caseId || ""}`;
            const position = this.replayed.get(cursor) || 0;
            if (position >= sequence.length && this.recordingExhaustedBehavior === "fail") {
                return {
                    action: "fail",
                    error: `HTTP recordings for ${stored.method} ${stored.url} are used up: ${sequence.length} recorded, request ${position + 1} made`,
                };
            }
            this.replayed.set(cursor, position + 1);
            return {
                action: "replay",
                response: serializeResponse(sequence[Math.min(position, sequence.length - 1)].entry),
            };
        }
        if (missingRecordingBehavior === "record") {
            return this.recordDecision(request);
        }
        if (missingRecordingBehavior === "bypass") {
            return { action: "bypass" };
        }
        return {
            action: "fail",
            error: `No HTTP recording matched ${stored.method} ${stored.url}`,
        };
    }
    record(request, response) {
        if (this.isExcluded(request)) {
            return;
        }
        const { caseId, testName: name, suiteName } = request.context || {};
        const recorded = this.toKeyedEntry(request, response, { recordedAt: new Date().toISOString() }, caseId || name || suiteName ? { caseId, name, suiteName } : undefined);
        // Responses can arrive in another order than their requests were made in.
        recorded.order = this.orders.get(request.id || "") ?? this.nextOrder++;
        this.orders.delete(request.id || "");
        this.recorded.push(recorded);
    }
    /** Writes the file, unless this is a replay that recorded nothing. */
    async save() {
        if (this.recorded.length === 0 && this.mode !== "record") {
            return;
        }
        const kept = this.loaded.filter((old) => !this.recorded.some(({ key, entry }) => key === old.key && sameCase(old.entry, entry.test?.caseId)));
        const recorded = [...this.recorded].sort((a, b) => a.order - b.order);
        const cassette = {
            schemaVersion: 2,
            createdAt: this.createdAt,
            updatedAt: new Date().toISOString(),
            sdksmithVersion: this.version,
            ...(this.meta ? { meta: JSON.parse(this.redactor.body(JSON.stringify(this.meta))) } : {}),
            entries: [...kept, ...recorded].map(({ entry }) => entry),
        };
        await mkdir(path.dirname(this.file), { recursive: true });
        const temporaryFile = `${this.file}.${process.pid}.${Date.now()}.tmp`;
        await writeFile(temporaryFile, `${JSON.stringify(cassette, null, 2)}\n`, "utf8");
        await rename(temporaryFile, this.file);
    }
    recordDecision(request) {
        if (request.id) {
            this.orders.set(request.id, this.nextOrder++);
        }
        return { action: "record" };
    }
    /** Redacts a request and derives its key. Recorded and live requests both go through here. */
    prepareRequest(received) {
        const request = withFixedBoundary(received);
        const stored = {
            method: request.method.toUpperCase(),
            url: canonicalUrl(this.redactor.url(request.url)),
            headers: normalizeHeaders(this.redactor.headerList(request.headers)),
            body: toCassetteBody(request.body, request.headers, this.redactor),
        };
        const headers = {};
        for (const [name, value] of stored.headers) {
            if (this.redactor.isRedactedHeader(name)) {
                continue;
            }
            if (this.ignoredHeaders.has("*") || this.ignoredHeaders.has(name)) {
                continue;
            }
            headers[name] = name in headers ? `${headers[name]}, ${value}` : value;
        }
        const draft = {
            method: stored.method,
            url: stored.url,
            headers,
            body: stored.body && structuredClone(Object.values(stored.body)[0]),
        };
        return { key: sha256(canonicalJson(this.match?.(draft) || draft)), stored };
    }
    toKeyedEntry(request, response, timings, test) {
        const { key, stored } = this.prepareRequest(request);
        return {
            key,
            order: 0,
            entry: {
                request: stored,
                response: {
                    status: response.status,
                    statusText: this.redactor.text(response.statusText || ""),
                    headers: this.redactor.headerList(response.headers),
                    body: toCassetteBody(response.body, response.headers, this.redactor),
                },
                timings,
                test,
            },
        };
    }
    isExcluded(request) {
        if (this.recordingExcludeUrls.length === 0) {
            return false;
        }
        const url = new URL(request.url);
        const normalizedUrl = canonicalUrl(request.url);
        return this.recordingExcludeUrls.some((exclusion) => {
            if (typeof exclusion === "string") {
                return normalizedUrl.startsWith(canonicalExclusionPrefix(exclusion));
            }
            if (exclusion instanceof RegExp) {
                exclusion.lastIndex = 0;
                return exclusion.test(normalizedUrl);
            }
            if (typeof exclusion === "function") {
                return exclusion(url, request);
            }
            return false;
        });
    }
}
function canonicalExclusionPrefix(pattern) {
    try {
        return canonicalUrl(pattern);
    }
    catch {
        return pattern;
    }
}
