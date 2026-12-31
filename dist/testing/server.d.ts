import type { HttpRecordingCassette } from "../recordings/cassette.js";
import type { OutboundThrottleRule, RunningServerMode, ServerLog } from "./types.js";
export interface ServerOptions {
    baseUrl: string;
    startCmd: string;
    buildCmd?: string;
    runningServer?: RunningServerMode;
    startupTimeout?: number;
    healthCheckInterval?: number;
    /** Decides what happens to the requests the server makes. */
    cassette?: HttpRecordingCassette;
    outboundThrottle?: OutboundThrottleRule[];
    onProgress?: (message: string) => void;
    signal?: AbortSignal;
    /** Variables for the server and its build. An empty one is removed. */
    env?: Record<string, string>;
}
/** The server under test, when the run starts it. */
export declare class TestServer {
    private readonly options;
    private child?;
    private readonly logs;
    private isRecording;
    private readonly unrecorded;
    private readonly killOnExit;
    constructor(options: ServerOptions);
    start(): Promise<void>;
    /** Ends the server and what it started. Does nothing to a server that was already running. */
    stop(): Promise<void>;
    logsFor(requestId: string): ServerLog[];
    /** Requests the server made in a way that recording cannot see into. */
    get unrecordedRequests(): string[];
    private get isInstrumented();
    private get port();
    private get environment();
    private progress;
    private kill;
    private spawnServer;
    private collect;
    private log;
    private receive;
    /** Why the server is not ready, or undefined when it is. */
    private healthProblem;
    private untilReady;
    private untilRecording;
    private startupError;
}
