import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { asRecord } from "../emit.js";
import { HttpRecordingCassette } from "../recordings/cassette.js";
import { headersOfContext } from "../recordings/protocol.js";
import { readPackageVersion } from "../version.js";
import { responseProblems } from "./assertions.js";
import { buildCoverage } from "./coverage.js";
import { applyMutation, CookieJar, resolveUrl, send, TimeoutError } from "./http.js";
import { authHook } from "./openapi.js";
import { createPlan, methodOf } from "./plan.js";
import { RateLimiter } from "./rate-limiter.js";
import { addCookie, applyLink, generators, linkValue, resolvePlaceholders, setPath } from "./runtime-values.js";
import { TestServer } from "./server.js";
import { writeSnapshot } from "./snapshot.js";
import { StorageSet } from "./storage/index.js";
const teardownTimeout = 15_000;
const logCaptureTimeout = 1000;
/** Plans and runs test cases. Rejects when the run cannot start; failed cases are in the result. */
export async function runTests(options) {
    const plan = await createPlan(options);
    return runPlan(plan, options);
}
export async function runPlan(plan, options) {
    assertTarget(options);
    const run = new Run(plan, options);
    return run.execute();
}
function assertTarget(options) {
    const { fetch, baseUrl, startCmd, buildCmd, recording = "off", outboundThrottle = [], storage = {} } = options;
    if (!fetch && !baseUrl) {
        throw new Error("Nothing to test: set baseUrl, or pass fetch.");
    }
    if (buildCmd && !startCmd) {
        throw new Error("buildCmd only runs before startCmd: set startCmd too.");
    }
    if (Object.keys(storage).length > 0 && (fetch || !startCmd)) {
        throw new Error("storage is for a server that sdksmith starts: set startCmd, not fetch.");
    }
    if (recording === "off" && outboundThrottle.length === 0) {
        return;
    }
    if (fetch || !startCmd) {
        throw new Error("recording and outboundThrottle apply to a server that sdksmith starts: set startCmd, not fetch.");
    }
}
class Run {
    plan;
    options;
    baseUrl;
    diagnostics;
    outcomes = new Map();
    limiter;
    jar = new CookieJar();
    state = { sessionCookie: null, completedCases: {} };
    userAgent = "";
    server;
    storage;
    /** The last case to start, when they run one at a time. */
    turn = Promise.resolve();
    constructor(plan, options) {
        this.plan = plan;
        this.options = options;
        this.baseUrl = options.baseUrl ?? "http://localhost";
        this.diagnostics = [...plan.diagnostics];
        this.limiter = new RateLimiter(options.rps);
    }
    async execute() {
        const { signal, snapshotFile, recordingRedact, startCmd, fetch, randomize } = this.options;
        const version = await readPackageVersion();
        this.userAgent = this.options.userAgent ?? `sdksmith/${version}`;
        if (this.plan.cases.some(({ skip, validation, operation }) => !skip && !operation && validation === "schema")) {
            await this.plan.validator.load();
        }
        const cassette = await this.openCassette(version);
        const cases = randomize ? shuffled(this.plan.cases) : this.plan.cases;
        let results = [];
        try {
            if (startCmd && !fetch && cases.some((planned) => !planned.skip)) {
                await this.startServer(startCmd, cassette);
            }
            results = await this.runCases(cases, cassette);
            if (this.storage && !signal?.aborted) {
                const isFullRun = this.options.isFullRun ?? this.plan.cases.length === this.plan.all.length;
                this.diagnostics.push(...(await this.storage.verify({ results, isFullRun })));
            }
        }
        finally {
            this.diagnostics.push(...((await this.storage?.close()) ?? []));
        }
        if (snapshotFile) {
            await writeSnapshot(snapshotFile, results, recordingRedact);
        }
        return this.summarize(results);
    }
    async startServer(startCmd, cassette) {
        const { storage = {}, traceStorage = false, serverStartupTimeout, serverHealthCheckInterval } = this.options;
        const onProgress = (message) => this.report((reporter) => reporter.onProgress?.(message));
        if (Object.keys(storage).length > 0) {
            this.storage = new StorageSet({ storage, trace: traceStorage, onProgress });
            await this.storage.open();
        }
        const server = new TestServer({
            ...this.options,
            baseUrl: this.baseUrl,
            startCmd,
            startupTimeout: serverStartupTimeout,
            healthCheckInterval: serverHealthCheckInterval,
            cassette,
            env: this.storage?.env,
            onProgress,
        });
        await server.start();
        this.server = server;
    }
    async runCases(cases, cassette) {
        const { signal } = this.options;
        const inPhase = (phase) => cases.filter((planned) => planned.phase === phase);
        try {
            this.report((reporter) => reporter.onRunStart?.(this.plan.cases.map(({ id, test, suiteName }) => ({ operationId: id, testName: test.name, suiteName }))));
            const setup = await this.runPhase(inPhase("setup"), signal);
            const isBlocked = this.plan.cases.some(({ phase, skip }) => phase === "setup" && skip && !skip.onPurpose);
            const isReady = !isBlocked && setup.every(({ status }) => status === "passed" || status === "skipped");
            await this.runPhase(inPhase("main"), signal, isReady ? undefined : "setup did not pass");
            // An interrupted run still cleans up, but does not keep the user waiting.
            await this.runPhase(inPhase("teardown"), signal?.aborted ? AbortSignal.timeout(teardownTimeout) : undefined);
            const outcomes = await Promise.all(this.plan.cases.map(({ id }) => this.outcomes.get(id)));
            return outcomes.flatMap((outcome) => outcome.results);
        }
        finally {
            // Before stored data is checked: the server may write until it has stopped.
            await this.server?.stop();
            await cassette?.save();
        }
    }
    async openCassette(version) {
        const { recording = "off", recordingFile = ".spectest/cassette.json" } = this.options;
        if (recording === "off") {
            return undefined;
        }
        const cassette = new HttpRecordingCassette({ ...this.options, mode: recording, file: recordingFile, version });
        await cassette.load();
        return cassette;
    }
    summarize(results) {
        const summary = {
            total: results.length,
            passed: 0,
            failed: 0,
            skipped: 0,
            "failed-precondition": 0,
            cancelled: 0,
        };
        for (const { status } of results) {
            summary[status]++;
        }
        const unrecorded = this.server?.unrecordedRequests ?? [];
        if (unrecorded.length > 0) {
            this.diagnostics.push({
                level: "error",
                code: "testing.unrecordedRequests",
                message: "Bun's node:http client cannot be intercepted, so these requests were neither recorded nor replayed. Use " +
                    `fetch, run the server with Node, or list them in recordingExcludeUrls: ${unrecorded.join(", ")}.`,
            });
        }
        // Skipping everything for want of examples or credentials tests nothing, and must not look like success. Nor may the
        // requests that are refused for want of them.
        const negative = new Set(this.plan.cases.flatMap(({ id, generated }) => (generated?.negative ? [id] : [])));
        const hasPassed = results.some(({ status, operationId }) => status === "passed" && !negative.has(operationId));
        const isBlocked = !hasPassed && this.plan.cases.some(({ skip }) => skip && !skip.onPurpose);
        if (isBlocked) {
            this.diagnostics.push({
                level: "error",
                code: "testing.nothingRan",
                message: "No case could run. Add the examples, auth hooks or links that the skipped ones lack.",
            });
        }
        const interrupted = this.options.signal?.aborted === true;
        return {
            passed: !interrupted &&
                summary.passed + summary.skipped === summary.total &&
                !this.diagnostics.some(({ level }) => level === "error"),
            interrupted,
            summary,
            results,
            diagnostics: this.diagnostics,
            ...(this.plan.document && { coverage: buildCoverage(this.plan, results) }),
        };
    }
    report(notify) {
        try {
            notify(this.options.reporter ?? {});
        }
        catch (error) {
            this.diagnostics.push({
                level: "error",
                code: "testing.reporter",
                message: `The reporter failed: ${error.message}`,
            });
        }
    }
    runPhase(cases, signal, blocked) {
        for (const planned of cases) {
            this.outcomes.set(planned.id, this.runWhenReady(planned, signal, blocked));
        }
        return Promise.all(cases.map(({ id }) => this.outcomes.get(id)));
    }
    async runWhenReady(planned, signal, blocked) {
        // The cases of a phase start together, so let the others register before looking one up.
        await undefined;
        const dependencies = await Promise.all(planned.dependsOn.map(async (id) => ({ id, status: (await this.outcomes.get(id))?.status })));
        const settle = (status, error) => {
            const result = { ...this.emptyResult(planned, 0), status, error };
            this.report((reporter) => reporter.onResult?.(result));
            return { status, results: [result] };
        };
        if (planned.skip) {
            return settle("skipped", planned.skip.reason);
        }
        if (signal?.aborted) {
            return settle("cancelled", "the run was stopped");
        }
        if (blocked) {
            return settle("failed-precondition", blocked);
        }
        if (planned.missing.length > 0) {
            return settle("failed-precondition", `depends on ${planned.missing.join(", ")}, which no case is called`);
        }
        const failed = dependencies.find(({ status }) => status !== "passed" && status !== "skipped");
        if (failed) {
            return settle("failed-precondition", `depends on ${failed.id}, which did not pass`);
        }
        const skipped = dependencies.find(({ status }) => status === "skipped");
        if (skipped) {
            return settle("skipped", `depends on ${skipped.id}, which was skipped`);
        }
        return this.storage && this.options.traceStorage
            ? this.runTraced(planned, this.storage, signal)
            : this.runAttempts(planned, signal);
    }
    /** Runs a case when no other does, so that what changed in stored data is its work. */
    runTraced(planned, storage, signal) {
        const outcome = this.turn.then(async () => {
            const own = await this.runAttempts(planned, signal);
            await storage.observe(planned.id);
            return own;
        });
        // A failure is the caller's to handle; the next case still gets its turn.
        this.turn = outcome.catch(() => undefined);
        return outcome;
    }
    /** `repeat` runs one after the other; `bombard` adds simultaneous requests to each. */
    async runAttempts(planned, signal) {
        const { repeat = 0, bombard = 0 } = planned.test;
        const values = generateValues(planned);
        const results = [];
        for (let round = 0; round <= repeat; round++) {
            const attempts = Array.from({ length: bombard + 1 }, async (_item, index) => {
                const result = await this.attempt(planned, results.length + index, values, signal);
                this.report((reporter) => reporter.onResult?.(result));
                return result;
            });
            results.push(...(await Promise.all(attempts)));
        }
        const failed = results.find(({ status }) => status !== "passed");
        if (!failed) {
            this.state.completedCases[planned.id] = results[0];
        }
        return { status: failed?.status ?? "passed", results };
    }
    async attempt(planned, attempt, { request, generated }, signal) {
        const { test } = planned;
        const startedAt = Date.now();
        const result = this.emptyResult(planned, attempt);
        if (Object.keys(generated).length > 0) {
            result.generatedValues = generated;
        }
        try {
            if (test.delay) {
                await sleep(test.delay, undefined, { signal });
            }
            const outgoing = await this.prepare(planned, copyRequest(request), result);
            result.request = outgoing;
            result.requestId = headerOf(outgoing.headers, "x-request-id") ?? null;
            await this.limiter.acquire(signal);
            const { response, url } = await send(this.withRunnerHeaders(planned, outgoing), {
                handler: this.options.fetch,
                baseUrl: this.baseUrl,
                timeout: test.timeout ?? this.options.timeout ?? 60_000,
                redirect: test.request?.redirect ?? (String(test.response?.status).startsWith("3") ? "manual" : undefined),
                signal,
            });
            const { status, headers, data } = response;
            result.response = { status, headers: Object.fromEntries(headers), data };
            if (this.isSameOrigin(url)) {
                this.jar.store(headers);
                this.state.sessionCookie = this.jar.header ?? null;
            }
            await this.afterResponse(planned, response, result.requestId);
            const problems = responseProblems(planned, response, this.plan.validator);
            result.status = problems.length === 0 ? "passed" : "failed";
            result.error = problems.length === 0 ? undefined : problems.join("\n");
        }
        catch (error) {
            result.status = signal?.aborted ? "cancelled" : "failed";
            result.error = signal?.aborted ? "the run was stopped" : error.message;
            result.timedOut = error instanceof TimeoutError || undefined;
        }
        result.latency = Date.now() - startedAt;
        if (result.status === "failed" && result.requestId !== null) {
            result.logs = this.server?.logsFor(result.requestId);
        }
        return result;
    }
    /** Credentials first, then links, then the user's hook, which has the last word. */
    async prepare(planned, request, result) {
        const { test, generated, beforeSend } = planned;
        let credentials = test.request?.credentials;
        for (const [schemeName, variant] of Object.entries(test.auth ?? {})) {
            if (!this.isSameOrigin(request.url)) {
                throw new Error(`auth is only sent to ${this.baseUrl}, not to ${request.url}`);
            }
            const schemes = this.plan.document?.securitySchemes ?? {};
            const mutation = await authHook(this.options, schemeName, variant)({
                schemeName,
                scheme: schemes[schemeName],
                operation: generated?.operation.operation,
                method: request.method,
                path: generated?.operation.path ?? test.endpoint,
            });
            if (mutation) {
                applyMutation(request, mutation);
                credentials = mutation.credentials ?? credentials;
            }
        }
        if (credentials === "include" && this.jar.header && this.isSameOrigin(request.url)) {
            addCookie(request.headers, this.jar.header);
        }
        for (const link of test.links ?? []) {
            const source = this.state.completedCases[link.from];
            applyLink(request, link, linkValue(link.value, source, this.state));
        }
        if (test.captureFromLogs && headerOf(request.headers, "x-request-id") === undefined) {
            request.headers["x-request-id"] = randomUUID();
        }
        // Kept even when the hook throws, to show what it was given.
        result.request = request;
        const changed = await beforeSend?.(request, JSON.parse(JSON.stringify(this.state)));
        return changed ?? request;
    }
    /** What the runner adds to a request, which the result leaves out. */
    withRunnerHeaders(planned, request) {
        const { recording = "off", missingRecordingBehavior = "fail" } = this.options;
        return {
            ...request,
            headers: {
                ...(headerOf(request.headers, "user-agent") === undefined && { "User-Agent": this.userAgent }),
                ...request.headers,
                ...(recording !== "off" &&
                    headersOfContext({
                        caseId: planned.id,
                        testName: planned.test.name,
                        suiteName: planned.suiteName,
                        mode: planned.test.recording ?? recording,
                        missingRecordingBehavior,
                    })),
            },
        };
    }
    async afterResponse(planned, response, requestId) {
        const { captureFromLogs } = planned.test;
        if (captureFromLogs) {
            this.state[captureFromLogs.into] = await this.captureLog(captureFromLogs, requestId);
        }
        await planned.postTest?.(response, this.state, {
            requestId,
            logs: requestId === null ? [] : (this.server?.logsFor(requestId) ?? []),
        });
    }
    // What the server prints reaches us through a pipe, often after its response.
    async captureLog({ pattern, group }, requestId) {
        const expression = new RegExp(pattern);
        const deadline = Date.now() + logCaptureTimeout;
        do {
            for (const { message } of this.server?.logsFor(requestId) ?? []) {
                const match = expression.exec(message);
                if (match) {
                    return match[group ?? 1] ?? match[0];
                }
            }
            await sleep(25);
        } while (this.server && Date.now() < deadline);
        throw new Error(`no server log with request ID ${requestId} matches ${expression}`);
    }
    isSameOrigin(url) {
        return new URL(resolveUrl(url, this.baseUrl)).origin === new URL(this.baseUrl).origin;
    }
    emptyResult({ id, test, suiteName }, attempt) {
        return {
            status: "failed",
            testName: test.name,
            operationId: id,
            suiteName,
            attempt,
            latency: 0,
            requestId: null,
        };
    }
}
/** The request of a case, with one set of fresh values for all its attempts. */
function generateValues({ test }) {
    const { headers = {}, body } = test.request ?? {};
    let request = {
        method: methodOf(test),
        url: test.endpoint,
        headers,
        ...(body !== undefined && { data: body }),
    };
    const generated = {};
    if (test.generate) {
        request = resolvePlaceholders(decodedPlaceholders(request));
        for (const [path, name] of Object.entries(test.generate)) {
            generated[path] = generators[name]();
            if (request.data !== null && typeof request.data === "object") {
                setPath(request.data, path.split("."), generated[path]);
            }
        }
    }
    return { request, generated };
}
/** Hooks may change a request in place. A body such as FormData is shared: it cannot be cloned. */
function copyRequest({ data, headers, ...request }) {
    const isPlain = Array.isArray(data) || (asRecord(data) && Object.getPrototypeOf(data) === Object.prototype);
    return {
        ...request,
        headers: { ...headers },
        ...(data !== undefined && { data: isPlain ? structuredClone(data) : data }),
    };
}
/** Placeholders in a generated URL were encoded with the rest of it. */
function decodedPlaceholders(request) {
    return { ...request, url: request.url.replace(/%7B%7B(uuid|timestamp|shortId)%7D%7D/gi, "{{$1}}") };
}
function headerOf(headers, name) {
    return Object.entries(headers).find(([key]) => key.toLowerCase() === name)?.[1];
}
function shuffled(items) {
    return items
        .map((item) => ({ item, order: Math.random() }))
        .sort((left, right) => left.order - right.order)
        .map(({ item }) => item);
}
