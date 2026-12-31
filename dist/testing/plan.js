import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { asRecord } from "../emit.js";
import { jsonEqual } from "../json.js";
import { loadOpenApiDocument } from "../loader.js";
import { checkTestOptions } from "./config.js";
import { authHook, CaseBuilder, expectsSuccess } from "./openapi.js";
import { matchOperation, readApiDocument, } from "./operations.js";
import { isSafeParser, SchemaValidator } from "./schema.js";
import { findSuites, loadSuite } from "./suites.js";
const phases = ["setup", "main", "teardown"];
export async function createPlan(options) {
    checkTestOptions(options);
    if (options.input !== undefined && options.document !== undefined) {
        throw new Error("Give either input or document, not both.");
    }
    const diagnostics = [];
    const input = options.input === undefined ? options.document : await loadOpenApiDocument(options.input);
    const document = input === undefined ? undefined : readApiDocument(input, options, diagnostics);
    for (const item of diagnostics) {
        // What is wrong with the document only matters where a case needs it, and that case is then skipped.
        item.level = "warning";
    }
    const builder = document && new CaseBuilder(document, options, diagnostics);
    if (options.negativeTests?.enabled || options.synthesizeExamples) {
        await builder?.validator.load();
    }
    const prefixOf = (operation) => builder?.prefixOf(operation) ?? "";
    const cases = [];
    const suites = [...(options.suites ?? [])];
    const { testDir, filePattern } = options;
    const files = options.suiteFiles ?? (testDir === undefined ? [] : await findSuites(testDir, filePattern));
    for (const file of files) {
        suites.push(await loadSuite(file));
    }
    suites.forEach((suite, index) => {
        cases.push(...suiteCases(suite, suite.name ?? `suite ${index + 1}`, options, cases));
    });
    if (document && builder && options.generateCases !== false) {
        const suiteName = String(asRecord(document.root.info)?.title ?? "OpenAPI");
        const operations = await generatedOperations(options);
        for (const operation of document.operations) {
            cases.push(...builder.cases(operation).map((item) => plannedCase(item.test, { suiteName, generated: item }, options)));
        }
        if (operations) {
            attachOperations(cases, operations, diagnostics);
        }
    }
    resolveDependencies(cases);
    const selected = select(cases, await selectionOf(options, document, prefixOf));
    return {
        cases: selected,
        all: cases,
        validator: builder?.validator ?? new SchemaValidator(),
        diagnostics: diagnostics.filter((item, index) => diagnostics.findIndex((other) => jsonEqual(other, item)) === index),
        document,
        prefixOf,
    };
}
function suiteCases(suite, suiteName, options, previous) {
    const inPhase = (tests, phase) => (tests ?? []).map((test) => ({ ...test, phase }));
    const tests = [...inPhase(suite.setup, "setup"), ...suite.tests, ...inPhase(suite.teardown, "teardown")];
    const names = new Set(previous.map((item) => item.id));
    return tests.map((test) => {
        if (typeof test?.name !== "string" || typeof test.endpoint !== "string") {
            throw new Error(`Every case in ${suiteName} needs a name and an endpoint.`);
        }
        // Without an ID the name serves as one, counted when it is taken.
        let id = test.operationId ?? test.name;
        for (let count = 2; test.operationId === undefined && names.has(id); count++) {
            id = `${test.name} #${count}`;
        }
        names.add(id);
        return plannedCase({ ...test, operationId: id }, { suiteName }, options);
    });
}
function plannedCase(test, { suiteName, generated }, options) {
    const planned = {
        id: test.operationId ?? test.name,
        test,
        suiteName,
        source: generated?.operation.pointer ?? suiteName,
        phase: test.phase ?? "main",
        tags: [test.tags ?? []].flat().map(String),
        dependsOn: test.dependsOn ?? [],
        missing: [],
        generated,
        validation: validationOf(test),
    };
    if (test.skip) {
        planned.skip = { reason: test.skipReason ?? "skipped", onPurpose: true };
        return planned;
    }
    const problem = generated?.problem ?? attachHooks(planned, options);
    if (problem) {
        planned.skip = { reason: problem, onPurpose: false };
    }
    return planned;
}
function validationOf({ response }) {
    if (response?.schema !== undefined) {
        return isSafeParser(response.schema) ? "safeParse" : "schema";
    }
    return response?.json === undefined ? "none" : "example";
}
/** Looks up the hooks a case names. Returns what is missing, if anything is. */
function attachHooks(planned, { auth, hooks }) {
    const { beforeSend, postTest } = planned.test;
    planned.beforeSend = typeof beforeSend === "string" ? hooks?.[beforeSend]?.beforeSend : beforeSend;
    planned.postTest = typeof postTest === "string" ? hooks?.[postTest]?.postTest : postTest;
    if (beforeSend && !planned.beforeSend) {
        return `no beforeSend in the hook '${String(beforeSend)}'`;
    }
    if (postTest && !planned.postTest) {
        return `no postTest in the hook '${String(postTest)}'`;
    }
    const missing = Object.entries(planned.test.auth ?? {}).find(([scheme, variant]) => !authHook({ auth }, scheme, variant));
    return missing && `no auth hook variant '${missing[1]}' for ${missing[0]}`;
}
async function generatedOperations({ operations }) {
    const loaded = typeof operations === "function" ? await operations() : operations;
    return loaded && Object.values(loaded);
}
/** Checks responses with generated schemas. A stale module is an error, never a reason to check less. */
function attachOperations(cases, operations, diagnostics) {
    const unknown = new Set();
    for (const planned of cases) {
        const target = planned.generated?.operation;
        if (!target || planned.skip || planned.validation !== "schema") {
            continue;
        }
        const operation = operations.find(({ method, path }) => method.toUpperCase() === target.method.toUpperCase() && path === target.path);
        const statuses = Object.entries(asRecord(operation?.responses) ?? {}).map(([, response]) => asRecord(response));
        if (!operation) {
            unknown.add(`${target.method} ${target.path}`);
        }
        else if (statuses.some((response) => response?.content !== undefined)) {
            planned.operation = operation;
            planned.validation = "generated";
        }
        else {
            diagnostics.push({
                level: "warning",
                code: "testing.noGeneratedSchema",
                message: "The generated operation has no response schemas, so the document's own are used.",
                path: target.pointer,
            });
        }
    }
    if (unknown.size > 0) {
        throw new Error(`test.operations does not have ${[...unknown].join(", ")}. Generate the code again.`);
    }
}
function resolveDependencies(cases) {
    const byId = new Map();
    for (const planned of cases) {
        const other = byId.get(planned.id);
        if (other) {
            const hint = other.generated || planned.generated ? " Set test.generateCases to false to run only suites." : "";
            throw new Error(`Two cases have the operationId "${planned.id}", in ${other.suiteName} and ${planned.suiteName}.${hint}`);
        }
        byId.set(planned.id, planned);
    }
    for (const planned of cases) {
        const ids = planned.dependsOn.map((id) => byId.get(id) ?? onlyCaseOf(id, cases));
        planned.missing = planned.dependsOn.filter((_id, index) => ids[index] === undefined);
        planned.dependsOn = ids.flatMap((item) => (item ? [item.id] : []));
    }
    const done = new Set();
    for (const planned of cases) {
        checkChain(planned, [], byId, done);
    }
}
/** An operation may be named for its only valid case, whose ID ends in the name of an example. */
function onlyCaseOf(operationId, cases) {
    const matches = cases.filter(({ generated }) => generated && !generated.negative && generated.operation.id === operationId);
    return matches.length === 1 ? matches[0] : undefined;
}
function checkChain(planned, chain, byId, done) {
    if (done.has(planned)) {
        return;
    }
    const path = [...chain, planned];
    if (chain.includes(planned)) {
        const cycle = path.slice(chain.indexOf(planned));
        throw new Error(`Cases depend on each other: ${cycle.map(({ id }) => id).join(" → ")}.`);
    }
    for (const id of planned.dependsOn) {
        const dependency = byId.get(id);
        if (phases.indexOf(dependency.phase) > phases.indexOf(planned.phase)) {
            throw new Error(`"${planned.id}" (${planned.phase}) depends on "${id}", which only runs in the later ${dependency.phase} phase.`);
        }
        checkChain(dependency, path, byId, done);
    }
    done.add(planned);
}
/** What the options ask to run. Undefined when they ask for everything. */
async function selectionOf(options, document, prefixOf) {
    const { tags = [], filter, happy } = options;
    const predicates = [];
    if (document?.narrowed) {
        predicates.push(({ generated, test }) => {
            const operation = generated?.operation ??
                matchOperation(document.operations, methodOf(test), pathnameOf(test.endpoint), prefixOf);
            return operation?.selected === true;
        });
    }
    if (tags.length > 0) {
        const wanted = tags.map((tag) => tag.toLowerCase());
        predicates.push((planned) => planned.tags.some((tag) => wanted.includes(tag.toLowerCase())));
    }
    if (happy || filter === "happy") {
        predicates.push(expectsSuccess);
    }
    if (filter === "failures") {
        const failed = await failedCases(options.snapshotFile);
        predicates.push(({ id }) => failed.has(id));
    }
    else if (filter && filter !== "happy") {
        const pattern = new RegExp(filter, "i");
        predicates.push(({ test }) => pattern.test(test.name));
    }
    return predicates;
}
async function failedCases(snapshotFile) {
    if (!snapshotFile || !existsSync(snapshotFile)) {
        throw new Error('The "failures" filter needs the snapshot of an earlier run: set snapshotFile.');
    }
    const { cases } = JSON.parse(await readFile(snapshotFile, "utf8"));
    return new Set(cases.filter(({ status }) => status !== "pass").map(({ operationId }) => operationId));
}
/** The matching cases, and all that they need: their dependencies, and the setup and teardown of their suites. */
function select(cases, predicates) {
    if (cases.some(({ test }) => test.focus)) {
        predicates = [...predicates, ({ test }) => test.focus === true];
    }
    const byId = new Map(cases.map((planned) => [planned.id, planned]));
    const chosen = new Set(cases.filter((planned) => predicates.every((matches) => matches(planned))));
    if (predicates.length > 0) {
        for (const planned of chosen) {
            const needed = [
                ...planned.dependsOn.map((id) => byId.get(id)),
                ...(planned.phase === "main"
                    ? cases.filter(({ phase, suiteName }) => phase !== "main" && suiteName === planned.suiteName)
                    : []),
            ];
            for (const item of needed) {
                if (!chosen.has(item)) {
                    item.requiredBy = planned.id;
                    chosen.add(item);
                }
            }
        }
    }
    return phases.flatMap((phase) => cases.filter((planned) => planned.phase === phase && chosen.has(planned)));
}
/** The method as it is sent. */
export function methodOf({ request }) {
    const method = request?.method ?? "GET";
    return /^(?:get|put|post|delete|options|head|patch|trace|query)$/i.test(method) ? method.toUpperCase() : method;
}
export function pathnameOf(endpoint) {
    return endpoint.replace(/^[a-z][a-z\d+.-]*:\/\/[^/]*/i, "").split("?")[0];
}
