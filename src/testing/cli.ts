import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { configPath, loadConfigFile } from "../config-file.js";
import type { ConversionDiagnostic } from "../diagnostics.js";
import { loadOpenApiSource } from "../loader.js";
import { checkTestConfig } from "./config.js";
import { formatCoverage, table } from "./coverage.js";
import { createPlan, methodOf, type Plan, type PlannedCase, type PlanOptions } from "./plan.js";
import { type RunOptions, type RunSummary, runPlan, type TestReporter } from "./run.js";
import { writeSuites } from "./scaffold.js";
import { findSuites, resolveSuite } from "./suites.js";
import type { TestConfig, TestResult } from "./types.js";

const usage = `Usage: sdksmith test [suite] [options]

Test an API with cases made from its OpenAPI document, and with the *.spectest.* suites of a project.
A suite named on the command line is all that runs.

Options also come from the config file, mostly from its test option; a flag overrides it.

What to test:
  --input <path>                 OpenAPI YAML or JSON file, or a directory of them.
  --overlay <file>               Apply an Overlay document to the input first. Repeatable, in order.
  --test-dir <dir>               Where suites are. Default: ./test.
  --base-url <url>               Where the API is.
  --start-cmd <command>          Start the server with this command, and stop it afterwards.
  --build-cmd <command>          Run this command before --start-cmd.
  --running-server <mode>        When a server already answers: reuse (default), fail or kill.

Which cases to run, with those they depend on:
  --operation <operationId>      Only cases of this operation. Repeatable.
  --include-tag <tag>            Only cases of operations with this tag. Repeatable.
  --exclude-tag <tag>            No cases of operations with this tag. Repeatable.
  --only-mcp                     Only cases of operations that get an MCP tool.
  --exclude-internal             No cases of x-internal operations.
  --exclude-deprecated           No cases of deprecated operations.
  --tag <tag>                    Only cases with this tag. Repeatable.
  --filter <pattern>             Only cases whose name matches; "failures" are those of the last --snapshot.
  --happy                        Only cases that expect success.

How to run them:
  --negative-tests               Also send invalid requests, and expect the documented 4xx response, and requests
                                 without valid credentials, and expect 401 or 403.
  --synthesize-examples          Make up the example values the document leaves out.
  --rps <number>                 Send at most this many requests per second.
  --timeout <ms>                 Fail a request after this long. Default: 60000.
  --randomize                    Shuffle the cases.
  --trace-storage                Run one case at a time, to tell which one made each difference in stored data.
  --recording <mode>             Outbound requests of the started server: off (default), record or replay.
  --recording-file <file>        Default: .spectest/cassette.json.
  --fail-on-warning              Exit 1, before any request, when the plan has warnings or lacks examples or auth.

What to write:
  --list                         List the cases, and run none.
  --write-suites <dir>           Write the document's cases as a suite to edit, and run none.
  --coverage-report              Print which operations were tested.
  --coverage-report-file <file>  Write that report to a file.
  --snapshot <file>              Write what each case sent and received, as JSON.

  --config <path>                Config file to use instead of the working directory's sdksmith.config.*.
  --no-config                    Ignore the working directory's config file.
  --help, -h                     Print this help text.
`;

const text = { type: "string" } as const;
const texts = { type: "string", multiple: true } as const;
const flag = { type: "boolean" } as const;

const flags = {
  input: text,
  overlay: texts,
  "test-dir": text,
  "base-url": text,
  "start-cmd": text,
  "build-cmd": text,
  "running-server": text,
  operation: texts,
  "include-tag": texts,
  "exclude-tag": texts,
  "only-mcp": flag,
  "exclude-internal": flag,
  "exclude-deprecated": flag,
  tag: texts,
  filter: text,
  happy: flag,
  "negative-tests": flag,
  "synthesize-examples": flag,
  rps: text,
  timeout: text,
  randomize: flag,
  "trace-storage": flag,
  recording: text,
  "recording-file": text,
  "fail-on-warning": flag,
  list: flag,
  "write-suites": text,
  "coverage-report": flag,
  "coverage-report-file": text,
  snapshot: text,
  config: text,
  "no-config": flag,
  help: { type: "boolean", short: "h" },
} as const;

const defaultTestDir = "test";

/** The flags that leave some of the project's cases out. */
const selectingFlags = [
  "operation",
  "include-tag",
  "exclude-tag",
  "only-mcp",
  "exclude-internal",
  "exclude-deprecated",
  "tag",
  "filter",
  "happy",
] as const;

type Flags = ReturnType<typeof parseFlags>["values"];

function parseFlags(argv: string[]) {
  return parseArgs({ args: argv, options: flags, allowPositionals: true, strict: true });
}

interface Settings {
  options: PlanOptions;
  /** Where to look for suites, when that was said. */
  testDir?: string;
  /** Whether a flag names another folder than the project's, which may have only some of its suites. */
  isOtherFolder: boolean;
  coverage?: CoverageOutput;
  failOnWarning: boolean;
  /** Overlay actions that changed nothing. */
  warnings: ConversionDiagnostic[];
}

interface CoverageOutput {
  /** Standard output when absent. */
  file?: string;
}

/** `sdksmith test`. Sets the exit code: 0 when all passed, 1 when not, 130 when interrupted. */
export async function runTestCommand(argv: string[]): Promise<void> {
  const { values, positionals } = parseFlags(argv);
  if (values.help) {
    process.stdout.write(usage);
    return;
  }
  if (positionals.length > 1) {
    throw new Error(`Name one suite at a time, not ${positionals.join(" and ")}.`);
  }
  if (values.list && values["write-suites"] !== undefined) {
    throw new Error("Use either --list or --write-suites.");
  }
  const { options, testDir, isOtherFolder, coverage, failOnWarning, warnings } = await resolveSettings(values);
  printDiagnostics(warnings);
  const [suite] = positionals;
  if (options.document === undefined && (coverage || values["write-suites"] !== undefined)) {
    throw new Error("A coverage report and --write-suites need an OpenAPI document: set --input.");
  }
  if (suite !== undefined) {
    options.generateCases = false;
    options.suiteFiles = [await resolveSuite(suite, testDir ?? defaultTestDir)];
  } else if (values["write-suites"] === undefined) {
    // Only a folder that was asked for has to exist.
    const hasSuites = testDir !== undefined || existsSync(defaultTestDir);
    options.suiteFiles = hasSuites ? await findSuites(testDir ?? defaultTestDir, options.filePattern) : [];
  } else {
    options.generateCases = true;
    options.suiteFiles = [];
  }

  const plan = await createPlan(options);
  printDiagnostics(plan.diagnostics);
  if (plan.cases.length === 0) {
    throw new Error(
      plan.all.length > 0
        ? `None of the ${plan.all.length} cases match.`
        : `There is nothing to test: no suites in ${testDir ?? defaultTestDir}, and no cases from an OpenAPI document.`,
    );
  }
  if (values["write-suites"] !== undefined) {
    process.stdout.write(`${await writeSuites(plan, values["write-suites"])}\n`);
    return;
  }
  if (values.list) {
    process.stdout.write(listing(plan));
    return;
  }
  const blocked = plan.cases.filter(({ skip }) => skip && !skip.onPurpose);
  if (failOnWarning && (warnings.length > 0 || plan.diagnostics.length > 0 || blocked.length > 0)) {
    for (const { id, skip } of blocked) {
      process.stderr.write(`warning testing.skipped ${id} ${skip!.reason}\n`);
    }
    process.exitCode = 1;
    return;
  }
  const isPartial = suite !== undefined || isOtherFolder || selectingFlags.some((name) => values[name] !== undefined);
  const isFullRun = !isPartial && !plan.cases.some(({ test }) => test.focus);
  await execute(plan, { ...options, isFullRun }, coverage);
}

async function execute(plan: Plan, options: RunOptions, coverage?: CoverageOutput): Promise<void> {
  const controller = new AbortController();
  let exitCode = 0;
  const interrupt = (_signal: NodeJS.Signals, code: number) => {
    if (exitCode !== 0) {
      // Asked twice: leave now. The server is stopped as the process exits.
      process.exit(exitCode);
    }
    exitCode = 128 + code;
    process.stderr.write("Stopping; interrupt again to skip the cleanup.\n");
    controller.abort(new Error("interrupted"));
  };
  process.on("SIGINT", interrupt).on("SIGTERM", interrupt);
  try {
    const runOptions: RunOptions = { ...options, signal: controller.signal, reporter: consoleReporter };
    const run = await runPlan(plan, runOptions);
    printDiagnostics(run.diagnostics.slice(plan.diagnostics.length));
    process.stdout.write(`\n${summaryLine(run.summary)}\n`);
    if (coverage) {
      const report = `${formatCoverage(run.coverage ?? [])}\n`;
      if (coverage.file === undefined) {
        process.stdout.write(`\n${report}`);
      } else {
        await mkdir(dirname(coverage.file), { recursive: true });
        await writeFile(coverage.file, report, "utf8");
      }
    }
    process.exitCode = exitCode || (run.passed ? 0 : 1);
  } catch (error) {
    if (exitCode === 0) {
      throw error;
    }
    process.exitCode = exitCode;
  } finally {
    process.off("SIGINT", interrupt).off("SIGTERM", interrupt);
  }
}

async function resolveSettings(values: Flags): Promise<Settings> {
  const loaded =
    values["no-config"] && values.config === undefined ? undefined : await loadConfigFile(values.config, process.cwd());
  const { test = {}, ...config } = loaded?.config ?? {};
  const label = loaded ? `${loaded.path}: test` : "test";
  const fromFile = (path: string | undefined) => configPath(loaded?.directory ?? process.cwd(), path);
  const { coverageReport, coverageReportFile, ...base } = checkTestConfig(test, label);
  const flagged = checkTestConfig(
    definedOnly({
      baseUrl: values["base-url"],
      startCmd: values["start-cmd"],
      buildCmd: values["build-cmd"],
      runningServer: values["running-server"],
      tags: values.tag,
      filter: values.filter,
      happy: values.happy,
      synthesizeExamples: values["synthesize-examples"],
      rps: numberOf(values.rps),
      timeout: numberOf(values.timeout),
      randomize: values.randomize,
      traceStorage: values["trace-storage"],
      recording: values.recording,
    }),
    "command line",
  );
  const input = values.input ?? fromFile(config.input);
  const exclude = config.bundle === undefined ? [] : [fromFile(config.bundle)!];
  const overlays = values.overlay ?? config.overlays?.map((file) => fromFile(file)!);
  const source = input === undefined ? undefined : await loadOpenApiSource(input, { exclude, overlays });
  const options: PlanOptions = {
    ...base,
    ...flagged,
    ...(values["negative-tests"] && { negativeTests: { ...base.negativeTests, enabled: true } }),
    snapshotFile: values.snapshot ?? fromFile(base.snapshotFile),
    recordingFile: values["recording-file"] ?? fromFile(base.recordingFile),
    storage:
      base.storage &&
      Object.fromEntries(
        Object.entries(base.storage).map(([name, storage]) => [
          name,
          {
            ...storage,
            schemaPath: fromFile(storage.schemaPath),
            beforePath: fromFile(storage.beforePath),
            afterPath: fromFile(storage.afterPath),
          },
        ]),
      ),
    includeInternal: values["exclude-internal"] ? false : config.includeInternal,
    includeDeprecated: values["exclude-deprecated"] ? false : config.includeDeprecated,
    includeTags: values["include-tag"] ?? config.includeTags,
    excludeTags: values["exclude-tag"] ?? config.excludeTags,
    operationIds: values.operation ?? config.operationIds,
    onlyMcp: values["only-mcp"] ?? config.onlyMcp,
    document: source?.document,
  };
  const projectTestDir = fromFile(base.testDir);
  const file = values["coverage-report-file"] ?? fromFile(coverageReportFile);
  return {
    options,
    coverage: values["coverage-report"] || coverageReport || file !== undefined ? { file } : undefined,
    testDir: values["test-dir"] ?? projectTestDir,
    isOtherFolder:
      values["test-dir"] !== undefined && resolve(values["test-dir"]) !== resolve(projectTestDir ?? defaultTestDir),
    failOnWarning: values["fail-on-warning"] ?? config.failOnWarning ?? false,
    warnings: source?.warnings ?? [],
  };
}

function definedOnly(values: Record<string, unknown>): Partial<TestConfig> {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));
}

function numberOf(value: string | undefined): number | undefined {
  return value === undefined ? undefined : Number(value);
}

function printDiagnostics(diagnostics: ConversionDiagnostic[]): void {
  for (const { level, code, path, message } of diagnostics) {
    process.stderr.write(`${level} ${code} ${path ?? "-"} ${message}\n`);
  }
}

function listing({ cases, all }: Plan): string {
  const state = ({ skip, requiredBy }: PlannedCase): string => {
    if (skip) {
      return `skip: ${skip.reason}`;
    }
    return requiredBy === undefined ? "run" : `run, for ${requiredBy}`;
  };
  const rows = cases.map((planned) => [
    planned.id,
    methodOf(planned.test),
    planned.test.endpoint,
    planned.phase,
    state(planned),
  ]);
  const others = all.length - cases.length;
  const skipped = cases.filter(({ skip }) => skip).length;
  const summary = `${cases.length - skipped} to run, ${skipped} skipped${others > 0 ? `, ${others} not selected` : ""}`;
  return `${[...table(rows), "", summary].join("\n")}\n`;
}

const consoleReporter: TestReporter = {
  onProgress: (message) => {
    process.stderr.write(`${message}\n`);
  },
  onResult: (result) => {
    process.stdout.write(resultLines(result));
  },
};

function resultLines(result: TestResult): string {
  const { status, suiteName, testName, attempt, latency, error, logs = [] } = result;
  const run = attempt > 0 ? ` #${attempt + 1}` : "";
  const head = `${status} ${suiteName} › ${testName}${run}`;
  if (status !== "passed" && status !== "failed") {
    return `${head}: ${error}\n`;
  }
  const details = [...(error?.split("\n") ?? []), ...logs.map(({ message }) => `server: ${message}`)];
  return [`${head} (${latency}ms)`, ...details.map((line) => `  ${line}`), ""].join("\n");
}

function summaryLine({ total, ...counts }: RunSummary): string {
  const parts = Object.entries(counts).filter(([status, count]) => count > 0 || status === "passed");
  return `${parts.map(([status, count]) => `${count} ${status}`).join(", ")} of ${total}`;
}
