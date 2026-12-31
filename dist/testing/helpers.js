// Each returns new cases, so a list can be used in more than one way.
/** Runs only these cases. */
export function focus(tests) {
    return tests.map((test) => ({ ...test, focus: true }));
}
export function skip(tests, skipReason) {
    return tests.map((test) => ({ ...test, skip: true, skipReason }));
}
/** Runs these cases before all others. */
export function setup(tests) {
    return tests.map((test) => ({ ...test, phase: "setup" }));
}
/** Runs these cases after all others, even when those fail. */
export function teardown(tests) {
    return tests.map((test) => ({ ...test, phase: "teardown" }));
}
/** Waits before each case. */
export function delay(tests, milliseconds) {
    return tests.map((test) => ({ ...test, delay: milliseconds }));
}
/** Runs each case that many more times, one after the other. */
export function repeat(tests, count) {
    return tests.map((test) => ({ ...test, repeat: count }));
}
/** Sends each request that many more times, all at once. */
export function bombard(tests, count) {
    return tests.map((test) => ({ ...test, bombard: count }));
}
/** Overrides the run's recording mode. */
export function recording(tests, mode) {
    return tests.map((test) => ({ ...test, recording: mode }));
}
/** Runs hooks in order, each on the request the one before it left. */
export function composeBeforeSend(...hooks) {
    return async (request, state) => {
        let current = request;
        for (const hook of hooks) {
            current = (await hook(current, state)) ?? current;
        }
        return current;
    };
}
/** Runs hooks in order. */
export function composePostTest(...hooks) {
    return async (response, state, context) => {
        for (const hook of hooks) {
            await hook(response, state, context);
        }
    };
}
