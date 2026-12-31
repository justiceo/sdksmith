/** Hands the rules to the preload of the server under test. */
export const throttleVariable = "SDKSMITH_THROTTLE";
/** JSON has no regular expressions, so a rule for one also carries its flags. */
export function serializeThrottleRules(rules) {
    return JSON.stringify(rules.map(({ match, rps }) => typeof match === "string" ? { source: match, rps } : { source: match.source, flags: match.flags, rps }));
}
export function parseThrottleRules(json) {
    return JSON.parse(json).map(({ source, flags, rps }) => ({
        rps,
        matches: (url) => (flags === undefined ? url.includes(source) : new RegExp(source, flags).test(url)),
    }));
}
