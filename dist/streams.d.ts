import type { SharedContext } from "./core.js";
interface StreamFormat {
    format: "sse" | "lines" | "sequence";
    jsonData?: boolean | string[];
    buffered?: string[];
}
export type StreamMap = Record<string, Record<string, StreamFormat>>;
export declare function streamItems(content: unknown, shared: SharedContext): Map<string, {
    info: StreamFormat;
    schema: unknown;
}>;
/** Framing metadata for clients without runtime schemas and for MCP tool selection. */
export declare function operationStreams(operation: Record<string, unknown>, shared: SharedContext): {
    streams: StreamMap | undefined;
    streamOnly: boolean;
};
export {};
