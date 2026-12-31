import type { GeneratorName, LogCapture, TestPhase } from "./types.js";
/** `x-spectest`, on an operation or on a named example, which overrides the operation's. */
interface SpectestExtension {
    status?: number;
    tags?: string[];
    skip?: boolean;
    skipReason?: string;
    phase?: TestPhase;
    dependsOn?: string[];
    beforeSend?: string;
    postTest?: string;
    /** A variant of the auth hooks, or "none". */
    security?: string;
    generate?: Record<string, GeneratorName>;
    captureFromLogs?: LogCapture;
    negative?: {
        enabled?: boolean;
        fields?: string[];
        status?: number;
        seedExample?: string;
    };
}
/** Reads the extension of an object. A mistake in it must not change what is sent, so it comes back as `problem`. */
export declare function readExtension(owner: unknown): SpectestExtension & {
    problem?: string;
};
export {};
