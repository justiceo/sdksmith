import type { ApiOperation } from "./operations.js";
import { matchOperation } from "./operations.js";
import { methodOf, type Plan, type PlannedCase, pathnameOf } from "./plan.js";
import type { TestResult } from "./types.js";

export type CoverageStatus = "passed" | "failed" | "skipped" | "covered-by-suite" | "not-selected" | "uncovered";

export interface OperationCoverage {
  method: string;
  path: string;
  operationId: string;
  status: CoverageStatus;
  /** Why it was skipped, or the case that covers it. */
  detail?: string;
  /** Of the cases made from its examples: how many passed, and how many there are. */
  passed: number;
  total: number;
  /** Negative cases that ran. */
  negative: number;
}

/** Which operations a run exercised. A failed case is never hidden by another that passed. */
export function buildCoverage(plan: Plan, results: TestResult[]): OperationCoverage[] {
  const { operations } = plan.document!;
  const statuses = new Map<string, Set<TestResult["status"]>>();
  for (const { operationId, status } of results) {
    statuses.set(operationId, (statuses.get(operationId) ?? new Set()).add(status));
  }
  const hasPassed = ({ id }: PlannedCase): boolean => jointStatus(statuses.get(id)) === "passed";
  const hasFailed = ({ id }: PlannedCase): boolean => {
    const status = jointStatus(statuses.get(id));
    return status !== undefined && status !== "passed" && status !== "skipped";
  };
  const suiteCases = new Map<ApiOperation, PlannedCase[]>();
  for (const planned of plan.all.filter(({ generated }) => !generated)) {
    const operation = matchOperation(
      operations,
      methodOf(planned.test),
      pathnameOf(planned.test.endpoint),
      plan.prefixOf,
    );
    if (operation) {
      suiteCases.set(operation, [...(suiteCases.get(operation) ?? []), planned]);
    }
  }
  return operations.map((operation) => {
    const own = plan.all.filter(({ generated }) => generated?.operation === operation);
    const positive = own.filter(({ generated }) => !generated!.negative);
    const covering = suiteCases.get(operation) ?? [];
    const failed = [...own, ...covering].find(hasFailed);
    const row = {
      method: operation.method,
      path: operation.path,
      operationId: operation.id,
      passed: positive.filter(hasPassed).length,
      total: positive.length,
      negative: own.filter((planned) => planned.generated!.negative && (hasPassed(planned) || hasFailed(planned)))
        .length,
    };
    if (failed) {
      return { ...row, status: "failed", detail: failed.id };
    }
    if (row.passed > 0) {
      return { ...row, status: "passed" };
    }
    const suiteCase = covering.find(hasPassed);
    if (suiteCase) {
      return { ...row, status: "covered-by-suite", detail: suiteCase.id };
    }
    const skipped = positive.find((planned) => planned.skip);
    if (skipped) {
      return { ...row, status: "skipped", detail: skipped.skip!.reason };
    }
    return { ...row, status: positive.length > 0 ? "not-selected" : "uncovered" };
  });
}

/** Passed only when every attempt did. */
function jointStatus(statuses: Set<TestResult["status"]> | undefined): TestResult["status"] | undefined {
  return statuses && ([...statuses].find((status) => status !== "passed") ?? "passed");
}

const labels: Record<CoverageStatus, string> = {
  passed: "passed",
  failed: "failed",
  skipped: "skipped",
  "covered-by-suite": "covered by a suite",
  "not-selected": "not selected",
  uncovered: "uncovered",
};

export function formatCoverage(rows: OperationCoverage[]): string {
  const covered = rows.filter(({ status }) => status === "passed" || status === "covered-by-suite").length;
  const cells = rows.map((row) => {
    const examples =
      row.status === "passed" && row.passed < row.total ? `, ${row.passed} of ${row.total} examples` : "";
    const negative = row.negative > 0 ? `, ${row.negative} negative` : "";
    const detail = row.detail ? ` (${row.detail})` : "";
    return [row.method, row.path, row.operationId, `${labels[row.status]}${detail}${examples}${negative}`];
  });
  return [...table(cells), "", `${covered} of ${rows.length} operations covered`].join("\n");
}

/** Lines up every column but the last. */
export function table(rows: string[][]): string[] {
  const widths = (rows[0] ?? []).map((_cell, column) => Math.max(...rows.map((row) => row[column]!.length)));
  return rows.map((row) =>
    row.map((cell, column) => (column === row.length - 1 ? cell : cell.padEnd(widths[column]!))).join("  "),
  );
}
