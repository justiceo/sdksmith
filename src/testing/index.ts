import type { ConversionDiagnostic } from "../diagnostics.js";
import { createPlan, methodOf, type PlanOptions, type ValidationMode } from "./plan.js";
import type { TestPhase } from "./types.js";

/** A case a run would execute, or skip. */
export interface PlannedTest {
  operationId: string;
  name: string;
  suiteName: string;
  /** The suite, or a JSON pointer to the operation. */
  source: string;
  method: string;
  /** With `{name}` in place of a value that a link supplies. */
  endpoint: string;
  phase: TestPhase;
  tags: string[];
  dependsOn: string[];
  /** Set when it was not selected itself: the case that needs it. */
  requiredBy?: string;
  skipReason?: string;
  /** How its response body is checked. */
  validation: ValidationMode;
}

export interface TestPlan {
  tests: PlannedTest[];
  diagnostics: ConversionDiagnostic[];
}

/** Says what `runTests` would do, without sending a request or calling a hook. */
export async function planTests(options: PlanOptions): Promise<TestPlan> {
  const { cases, diagnostics } = await createPlan(options);
  const tests = cases.map(({ id, test, skip, suiteName, source, phase, tags, dependsOn, requiredBy, validation }) => ({
    operationId: id,
    name: test.name,
    suiteName,
    source,
    method: methodOf(test),
    endpoint: test.endpoint,
    phase,
    tags,
    dependsOn,
    ...(requiredBy !== undefined && { requiredBy }),
    ...(skip && { skipReason: skip.reason }),
    validation,
  }));
  return { tests, diagnostics };
}

export type { CoverageStatus, OperationCoverage } from "./coverage.js";
export type { RequestHandler } from "./http.js";
export type { PlanOptions, ValidationMode } from "./plan.js";
export { type RunOptions, type RunSummary, runTests, type TestReporter, type TestRun } from "./run.js";
export type {
  AuthContext,
  AuthHook,
  AuthMutation,
  BeforeSendHook,
  ExpectedResponse,
  GeneratorName,
  LogCapture,
  NegativeTestsConfig,
  OutboundThrottleRule,
  OutgoingRequest,
  PostTestContext,
  PostTestHook,
  ReceivedResponse,
  RunningServerMode,
  SafeParser,
  ServerLog,
  StatusRange,
  StorageConfig,
  StorageInitContext,
  StorageRow,
  StorageType,
  StorageVerifyContext,
  TestCase,
  TestConfig,
  TestHooks,
  TestLink,
  TestOperation,
  TestOperations,
  TestPhase,
  TestRequest,
  TestResult,
  TestState,
  TestStatus,
  TestSuite,
} from "./types.js";
