import type { OutboundThrottleRule } from "./types.js";

/** Hands the rules to the preload of the server under test. */
export const throttleVariable = "SDKSMITH_THROTTLE";

interface SerializedRule {
  source: string;
  flags?: string;
  rps: number;
}

/** JSON has no regular expressions, so a rule for one also carries its flags. */
export function serializeThrottleRules(rules: OutboundThrottleRule[]): string {
  return JSON.stringify(
    rules.map(
      ({ match, rps }): SerializedRule =>
        typeof match === "string" ? { source: match, rps } : { source: match.source, flags: match.flags, rps },
    ),
  );
}

export function parseThrottleRules(json: string): { matches(url: string): boolean; rps: number }[] {
  return (JSON.parse(json) as SerializedRule[]).map(({ source, flags, rps }) => ({
    rps,
    matches: (url) => (flags === undefined ? url.includes(source) : new RegExp(source, flags).test(url)),
  }));
}
