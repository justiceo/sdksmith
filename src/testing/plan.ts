import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import type { ConversionDiagnostic } from "../diagnostics.js";
import { asRecord } from "../emit.js";
import { jsonEqual } from "../json.js";
import { loadOpenApiDocument } from "../loader.js";
import { checkTestOptions } from "./config.js";
import { authHook, CaseBuilder, expectsSuccess, type GeneratedCase } from "./openapi.js";
import {
  type ApiDocument,
  type ApiOperation,
  matchOperation,
  type OperationSelection,
  readApiDocument,
} from "./operations.js";
import { isSafeParser, SchemaValidator } from "./schema.js";
import { findSuites, loadSuite } from "./suites.js";
import type {
  BeforeSendHook,
  PostTestHook,
  TestCase,
  TestConfig,
  TestOperation,
  TestPhase,
  TestSuite,
} from "./types.js";

/** The coverage options are for the command; a run always returns its coverage. */
export interface PlanOptions extends Omit<TestConfig, "coverageReport" | "coverageReportFile">, OperationSelection {
  /** Path of the OpenAPI document, or of a folder of parts. */
  input?: string;
  /** The OpenAPI document itself, in place of `input`. */
  document?: unknown;
  suites?: TestSuite[];
  /** Paths of the suite files to load, in place of all those in `testDir`. */
  suiteFiles?: string[];
}

/** How the body of a response is checked. */
export type ValidationMode = "generated" | "safeParse" | "schema" | "example" | "none";

export interface PlannedCase {
  id: string;
  test: TestCase;
  suiteName: string;
  /** The suite, or a JSON pointer into the document. */
  source: string;
  phase: TestPhase;
  tags: string[];
  /** IDs of cases, all known. */
  dependsOn: string[];
  /** Dependencies that no case has. */
  missing: string[];
  beforeSend?: BeforeSendHook;
  postTest?: PostTestHook;
  generated?: GeneratedCase;
  /** The generated operation whose schemas check its response. */
  operation?: TestOperation;
  validation: ValidationMode;
  /** Set when it is not to run. */
  skip?: { reason: string; onPurpose: boolean };
  /** The case it runs for, when it was not selected itself. */
  requiredBy?: string;
}

export interface Plan {
  /** In phase order: what depends on a case comes in the same phase or a later one. */
  cases: PlannedCase[];
  /** Every case, selected or not. */
  all: PlannedCase[];
  validator: SchemaValidator;
  diagnostics: ConversionDiagnostic[];
  document?: ApiDocument;
  prefixOf: (operation: ApiOperation) => string;
}

const phases: TestPhase[] = ["setup", "main", "teardown"];

export async function createPlan(options: PlanOptions): Promise<Plan> {
  checkTestOptions(options);
  if (options.input !== undefined && options.document !== undefined) {
    throw new Error("Give either input or document, not both.");
  }
  const diagnostics: ConversionDiagnostic[] = [];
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
  const prefixOf = (operation: ApiOperation): string => builder?.prefixOf(operation) ?? "";

  const cases: PlannedCase[] = [];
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
      cases.push(
        ...builder.cases(operation).map((item) => plannedCase(item.test, { suiteName, generated: item }, options)),
      );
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
    diagnostics: diagnostics.filter(
      (item, index) => diagnostics.findIndex((other) => jsonEqual(other, item)) === index,
    ),
    document,
    prefixOf,
  };
}

function suiteCases(suite: TestSuite, suiteName: string, options: PlanOptions, previous: PlannedCase[]): PlannedCase[] {
  const inPhase = (tests: TestCase[] | undefined, phase: TestPhase): TestCase[] =>
    (tests ?? []).map((test) => ({ ...test, phase }));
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

function plannedCase(
  test: TestCase,
  { suiteName, generated }: { suiteName: string; generated?: GeneratedCase },
  options: PlanOptions,
): PlannedCase {
  const planned: PlannedCase = {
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

function validationOf({ response }: TestCase): ValidationMode {
  if (response?.schema !== undefined) {
    return isSafeParser(response.schema) ? "safeParse" : "schema";
  }
  return response?.json === undefined ? "none" : "example";
}

/** Looks up the hooks a case names. Returns what is missing, if anything is. */
function attachHooks(planned: PlannedCase, { auth, hooks }: PlanOptions): string | undefined {
  const { beforeSend, postTest } = planned.test;
  planned.beforeSend = typeof beforeSend === "string" ? hooks?.[beforeSend]?.beforeSend : beforeSend;
  planned.postTest = typeof postTest === "string" ? hooks?.[postTest]?.postTest : postTest;
  if (beforeSend && !planned.beforeSend) {
    return `no beforeSend in the hook '${String(beforeSend)}'`;
  }
  if (postTest && !planned.postTest) {
    return `no postTest in the hook '${String(postTest)}'`;
  }
  const missing = Object.entries(planned.test.auth ?? {}).find(
    ([scheme, variant]) => !authHook({ auth }, scheme, variant),
  );
  return missing && `no auth hook variant '${missing[1]}' for ${missing[0]}`;
}

async function generatedOperations({ operations }: PlanOptions): Promise<TestOperation[] | undefined> {
  const loaded = typeof operations === "function" ? await operations() : operations;
  return loaded && Object.values(loaded);
}

/** Checks responses with generated schemas. A stale module is an error, never a reason to check less. */
function attachOperations(
  cases: PlannedCase[],
  operations: TestOperation[],
  diagnostics: ConversionDiagnostic[],
): void {
  const unknown = new Set<string>();
  for (const planned of cases) {
    const target = planned.generated?.operation;
    if (!target || planned.skip || planned.validation !== "schema") {
      continue;
    }
    const operation = operations.find(
      ({ method, path }) => method.toUpperCase() === target.method.toUpperCase() && path === target.path,
    );
    const statuses = Object.entries(asRecord(operation?.responses) ?? {}).map(([, response]) => asRecord(response));
    if (!operation) {
      unknown.add(`${target.method} ${target.path}`);
    } else if (statuses.some((response) => response?.content !== undefined)) {
      planned.operation = operation;
      planned.validation = "generated";
    } else {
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

function resolveDependencies(cases: PlannedCase[]): void {
  const byId = new Map<string, PlannedCase>();
  for (const planned of cases) {
    const other = byId.get(planned.id);
    if (other) {
      const hint = other.generated || planned.generated ? " Set test.generateCases to false to run only suites." : "";
      throw new Error(
        `Two cases have the operationId "${planned.id}", in ${other.suiteName} and ${planned.suiteName}.${hint}`,
      );
    }
    byId.set(planned.id, planned);
  }
  for (const planned of cases) {
    const ids = planned.dependsOn.map((id) => byId.get(id) ?? onlyCaseOf(id, cases));
    planned.missing = planned.dependsOn.filter((_id, index) => ids[index] === undefined);
    planned.dependsOn = ids.flatMap((item) => (item ? [item.id] : []));
  }
  const done = new Set<PlannedCase>();
  for (const planned of cases) {
    checkChain(planned, [], byId, done);
  }
}

/** An operation may be named for its only valid case, whose ID ends in the name of an example. */
function onlyCaseOf(operationId: string, cases: PlannedCase[]): PlannedCase | undefined {
  const matches = cases.filter(
    ({ generated }) => generated && !generated.negative && generated.operation.id === operationId,
  );
  return matches.length === 1 ? matches[0] : undefined;
}

function checkChain(
  planned: PlannedCase,
  chain: PlannedCase[],
  byId: Map<string, PlannedCase>,
  done: Set<PlannedCase>,
): void {
  if (done.has(planned)) {
    return;
  }
  const path = [...chain, planned];
  if (chain.includes(planned)) {
    const cycle = path.slice(chain.indexOf(planned));
    throw new Error(`Cases depend on each other: ${cycle.map(({ id }) => id).join(" → ")}.`);
  }
  for (const id of planned.dependsOn) {
    const dependency = byId.get(id)!;
    if (phases.indexOf(dependency.phase) > phases.indexOf(planned.phase)) {
      throw new Error(
        `"${planned.id}" (${planned.phase}) depends on "${id}", which only runs in the later ${dependency.phase} phase.`,
      );
    }
    checkChain(dependency, path, byId, done);
  }
  done.add(planned);
}

type Predicate = (planned: PlannedCase) => boolean;

/** What the options ask to run. Undefined when they ask for everything. */
async function selectionOf(
  options: PlanOptions,
  document: ApiDocument | undefined,
  prefixOf: (operation: ApiOperation) => string,
): Promise<Predicate[]> {
  const { tags = [], filter, happy } = options;
  const predicates: Predicate[] = [];
  if (document?.narrowed) {
    predicates.push(({ generated, test }) => {
      const operation =
        generated?.operation ??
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
  } else if (filter && filter !== "happy") {
    const pattern = new RegExp(filter, "i");
    predicates.push(({ test }) => pattern.test(test.name));
  }
  return predicates;
}

async function failedCases(snapshotFile: string | undefined): Promise<Set<string>> {
  if (!snapshotFile || !existsSync(snapshotFile)) {
    throw new Error('The "failures" filter needs the snapshot of an earlier run: set snapshotFile.');
  }
  const { cases } = JSON.parse(await readFile(snapshotFile, "utf8")) as {
    cases: { operationId: string; status: string }[];
  };
  return new Set(cases.filter(({ status }) => status !== "pass").map(({ operationId }) => operationId));
}

/** The matching cases, and all that they need: their dependencies, and the setup and teardown of their suites. */
function select(cases: PlannedCase[], predicates: Predicate[]): PlannedCase[] {
  if (cases.some(({ test }) => test.focus)) {
    predicates = [...predicates, ({ test }) => test.focus === true];
  }
  const byId = new Map(cases.map((planned) => [planned.id, planned]));
  const chosen = new Set(cases.filter((planned) => predicates.every((matches) => matches(planned))));
  if (predicates.length > 0) {
    for (const planned of chosen) {
      const needed = [
        ...planned.dependsOn.map((id) => byId.get(id)!),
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
export function methodOf({ request }: TestCase): string {
  const method = request?.method ?? "GET";
  return /^(?:get|put|post|delete|options|head|patch|trace|query)$/i.test(method) ? method.toUpperCase() : method;
}

export function pathnameOf(endpoint: string): string {
  return endpoint.replace(/^[a-z][a-z\d+.-]*:\/\/[^/]*/i, "").split("?")[0]!;
}
