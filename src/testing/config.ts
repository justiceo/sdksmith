import { asRecord } from "../emit.js";
import { findRedactProblem } from "../recordings/redact.js";
import type { TestConfig } from "./types.js";

type Check = [test: (value: unknown) => boolean, expected: string];

const text: Check = [(value) => typeof value === "string" && value !== "", "a string"];
const flag: Check = [(value) => typeof value === "boolean", "true or false"];
const texts: Check = [
  (value) => Array.isArray(value) && value.every((item) => typeof item === "string"),
  "a list of strings",
];
const object: Check = [(value) => asRecord(value) !== undefined, "an object"];
const positive: Check = [(value) => typeof value === "number" && value > 0, "a positive number"];
const count: Check = [(value) => Number.isInteger(value) && Number(value) >= 0, "a whole number"];
const callable: Check = [(value) => typeof value === "function", "a function"];
const pattern: Check = [isPattern, "a regular expression"];
const url: Check = [
  (value) => typeof value === "string" && /^https?:\/\/[^?#]+$/.test(value) && URL.canParse(value),
  "an http(s) URL without a query",
];

function oneOf(...values: string[]): Check {
  return [(value) => values.includes(String(value)), values.join(", ")];
}

function isPattern(value: unknown): boolean {
  if (typeof value !== "string") {
    return false;
  }
  try {
    new RegExp(value);
  } catch {
    return false;
  }
  return true;
}

function isMatcher(value: unknown): boolean {
  return (typeof value === "string" && value !== "") || value instanceof RegExp;
}

// A Record over the interface's keys, so adding an option without a check here does not compile.
const checks: Record<keyof TestConfig, Check> = {
  baseUrl: url,
  testDir: text,
  filePattern: pattern,
  generateCases: flag,
  synthesizeExamples: flag,
  operations: [
    (value) => object[0](value) || callable[0](value),
    "an object of operations, or a function that returns one",
  ],
  startCmd: text,
  buildCmd: text,
  runningServer: oneOf("reuse", "fail", "kill"),
  serverStartupTimeout: positive,
  serverHealthCheckInterval: positive,
  tags: texts,
  filter: pattern,
  happy: flag,
  randomize: flag,
  rps: positive,
  timeout: positive,
  snapshotFile: text,
  userAgent: text,
  auth: [
    (value) =>
      Object.values(asRecord(value) ?? { value }).every(
        (hook) => typeof hook === "function" || Object.values(asRecord(hook) ?? { hook }).every(callable[0]),
      ),
    "an object with a function, or functions by variant, for each scheme",
  ],
  hooks: [
    (value) =>
      Object.values(asRecord(value) ?? { value }).every((hook) =>
        Object.entries(asRecord(hook) ?? { hook }).every(
          ([name, item]) => ["beforeSend", "postTest"].includes(name) && typeof item === "function",
        ),
      ),
    "an object with { beforeSend, postTest } functions for each name",
  ],
  negativeTests: object,
  openapiServer: [(value) => text[0](value) || count[0](value), "the URL or the index of a server"],
  coverageReport: flag,
  coverageReportFile: text,
  recording: oneOf("off", "replay", "record"),
  recordingFile: text,
  missingRecordingBehavior: oneOf("fail", "record", "bypass"),
  recordingExhaustedBehavior: oneOf("last", "fail"),
  recordingExcludeUrls: [
    (value) => Array.isArray(value) && value.every((item) => isMatcher(item) || typeof item === "function"),
    "a list of strings, patterns or functions",
  ],
  recordingRedact: object,
  recordingIgnoreHeaders: texts,
  recordingMatch: callable,
  outboundThrottle: [
    (value) =>
      Array.isArray(value) &&
      value.every((rule) => isMatcher(asRecord(rule)?.match) && positive[0](asRecord(rule)?.rps)),
    "a list of { match, rps }",
  ],
};

const negativeChecks: Record<keyof NonNullable<TestConfig["negativeTests"]>, Check> = {
  enabled: flag,
  maxCasesPerOperation: count,
  excludeTags: texts,
};

/** Checks the values of the options a run was given. */
export function checkTestOptions(options: TestConfig, label = "options"): void {
  checkValues(options, checks, label);
  if (options.negativeTests) {
    rejectUnknown(options.negativeTests, negativeChecks, `${label}.negativeTests`);
    checkValues(options.negativeTests, negativeChecks, `${label}.negativeTests`);
  }
  const problem = options.recordingRedact && findRedactProblem(options.recordingRedact);
  if (problem) {
    throw new Error(`${label}: ${problem}.`);
  }
}

/** Checks the `test` option of a config file, where an unknown key is usually a typo. */
export function checkTestConfig(value: unknown, label: string): TestConfig {
  const config = asRecord(value);
  if (!config) {
    throw new Error(`${label} must be an object.`);
  }
  rejectUnknown(config, checks, label);
  checkTestOptions(config, label);
  return config;
}

function checkValues(values: object, table: Record<string, Check>, label: string): void {
  for (const [key, value] of Object.entries(values)) {
    const check = Object.hasOwn(table, key) ? table[key] : undefined;
    if (check && value !== undefined && !check[0](value)) {
      throw new Error(`${label}.${key} must be ${check[1]}.`);
    }
  }
}

function rejectUnknown(values: object, table: Record<string, Check>, label: string): void {
  const unknown = Object.keys(values).filter((key) => !Object.hasOwn(table, key));
  if (unknown.length > 0) {
    throw new Error(`${label} has options sdksmith does not know: ${unknown.join(", ")}.`);
  }
}
