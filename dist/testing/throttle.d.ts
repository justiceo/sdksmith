import type { OutboundThrottleRule } from "./types.js";
/** Hands the rules to the preload of the server under test. */
export declare const throttleVariable = "SDKSMITH_THROTTLE";
/** JSON has no regular expressions, so a rule for one also carries its flags. */
export declare function serializeThrottleRules(rules: OutboundThrottleRule[]): string;
export declare function parseThrottleRules(json: string): {
    matches(url: string): boolean;
    rps: number;
}[];
