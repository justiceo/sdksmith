import { matchOperation } from "./operations.js";
import { methodOf, pathnameOf } from "./plan.js";
/** Which operations a run exercised. A failed case is never hidden by another that passed. */
export function buildCoverage(plan, results) {
    const { operations } = plan.document;
    const statuses = new Map();
    for (const { operationId, status } of results) {
        statuses.set(operationId, (statuses.get(operationId) ?? new Set()).add(status));
    }
    const hasPassed = ({ id }) => jointStatus(statuses.get(id)) === "passed";
    const hasFailed = ({ id }) => {
        const status = jointStatus(statuses.get(id));
        return status !== undefined && status !== "passed" && status !== "skipped";
    };
    const suiteCases = new Map();
    for (const planned of plan.all.filter(({ generated }) => !generated)) {
        const operation = matchOperation(operations, methodOf(planned.test), pathnameOf(planned.test.endpoint), plan.prefixOf);
        if (operation) {
            suiteCases.set(operation, [...(suiteCases.get(operation) ?? []), planned]);
        }
    }
    return operations.map((operation) => {
        const own = plan.all.filter(({ generated }) => generated?.operation === operation);
        const positive = own.filter(({ generated }) => !generated.negative);
        const covering = suiteCases.get(operation) ?? [];
        const failed = [...own, ...covering].find(hasFailed);
        const row = {
            method: operation.method,
            path: operation.path,
            operationId: operation.id,
            passed: positive.filter(hasPassed).length,
            total: positive.length,
            negative: own.filter((planned) => planned.generated.negative && (hasPassed(planned) || hasFailed(planned)))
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
            return { ...row, status: "skipped", detail: skipped.skip.reason };
        }
        return { ...row, status: positive.length > 0 ? "not-selected" : "uncovered" };
    });
}
/** Passed only when every attempt did. */
function jointStatus(statuses) {
    return statuses && ([...statuses].find((status) => status !== "passed") ?? "passed");
}
const labels = {
    passed: "passed",
    failed: "failed",
    skipped: "skipped",
    "covered-by-suite": "covered by a suite",
    "not-selected": "not selected",
    uncovered: "uncovered",
};
export function formatCoverage(rows) {
    const covered = rows.filter(({ status }) => status === "passed" || status === "covered-by-suite").length;
    const cells = rows.map((row) => {
        const examples = row.status === "passed" && row.passed < row.total ? `, ${row.passed} of ${row.total} examples` : "";
        const negative = row.negative > 0 ? `, ${row.negative} negative` : "";
        const detail = row.detail ? ` (${row.detail})` : "";
        return [row.method, row.path, row.operationId, `${labels[row.status]}${detail}${examples}${negative}`];
    });
    return [...table(cells), "", `${covered} of ${rows.length} operations covered`].join("\n");
}
/** Lines up every column but the last. */
export function table(rows) {
    const widths = (rows[0] ?? []).map((_cell, column) => Math.max(...rows.map((row) => row[column].length)));
    return rows.map((row) => row.map((cell, column) => (column === row.length - 1 ? cell : cell.padEnd(widths[column]))).join("  "));
}
