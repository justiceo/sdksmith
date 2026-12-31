import { createPlan, methodOf } from "./plan.js";
/** Says what `runTests` would do, without sending a request or calling a hook. */
export async function planTests(options) {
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
export { runTests } from "./run.js";
