import type { RecordingBehaviorOptions, RecordingMode } from "../recordings/index.js";
export type TestPhase = "setup" | "main" | "teardown";
/** Any status of one class, as OpenAPI spells it. */
export type StatusRange = "1XX" | "2XX" | "3XX" | "4XX" | "5XX";
export type RunningServerMode = "reuse" | "fail" | "kill";
export type GeneratorName = "uuid" | "timestamp" | "shortId";
/** The request as it is about to be sent, which `beforeSend` may change in place or replace. */
export interface OutgoingRequest {
    method: string;
    /** The path under the base URL, with its query, or an absolute URL. */
    url: string;
    headers: Record<string, string>;
    /** The body: an object or array is sent as JSON. */
    data?: unknown;
}
/** The response `postTest` receives. */
export interface ReceivedResponse {
    status: number;
    headers: Headers;
    /** The parsed body when it is JSON, else its text; null when empty. */
    data: unknown;
}
/** What hooks share for the length of a run. `postTest` may add its own keys. */
export interface TestState {
    /** The cookies the server has set so far, as a `Cookie` header. */
    sessionCookie: string | null;
    /** The result of each case that has passed, by its `operationId`. */
    completedCases: Record<string, TestResult>;
    [stateKey: string]: unknown;
}
export interface ServerLog {
    timestamp: string;
    message: string;
    type: "stdout" | "stderr";
}
export interface PostTestContext {
    requestId: string | null;
    /** What the server started by this run printed that mentions the request ID. */
    logs: ServerLog[];
}
/** `state` is a copy: only `postTest` can change it. */
export type BeforeSendHook = (request: OutgoingRequest, state: TestState) => OutgoingRequest | undefined | void | Promise<OutgoingRequest | undefined | void>;
export type PostTestHook = (response: ReceivedResponse, state: TestState, context: PostTestContext) => void | Promise<void>;
export interface TestHooks {
    beforeSend?: BeforeSendHook;
    postTest?: PostTestHook;
}
/** Fills one part of a request from what an earlier case sent or received. */
export interface TestLink {
    /** The `operationId` of the case the value comes from. */
    from: string;
    /** An OpenAPI runtime expression, such as `$response.body#/id`, or a constant. */
    value: unknown;
    in: "path" | "query" | "header" | "cookie" | "body";
    /** The parameter to set. */
    name?: string;
    /** For the body, a JSON pointer to the field to set; the whole body when absent. */
    target?: string;
}
export interface TestRequest {
    method?: string;
    headers?: Record<string, string>;
    body?: unknown;
    /** "include" sends the cookies the server has set earlier in the run. */
    credentials?: RequestInit["credentials"];
    redirect?: RequestInit["redirect"];
}
/** Anything with Zod's `safeParse`. */
export interface SafeParser {
    safeParse(data: unknown): {
        success: boolean;
        error?: {
            issues: readonly {
                message: string;
                path?: readonly PropertyKey[];
            }[];
        };
    };
}
export interface ExpectedResponse {
    /** Default: any 2xx status. */
    status?: number | StatusRange;
    /** Expected headers; `true` asks only that the header is there. */
    headers?: Record<string, string | boolean>;
    /** Fields the JSON body must have, by equality. Other fields are allowed. */
    json?: unknown;
    /** A Zod schema, a JSON Schema or an OpenAPI Schema Object. */
    schema?: unknown;
}
/** Keeps what a pattern finds in the server's logs, as `state[into]`. */
export interface LogCapture {
    pattern: string;
    into: string;
    /** Default: the first group, or the whole match. */
    group?: number;
}
/** A case as a `*.spectest.*` file spells it. It is plain data, but for the hooks given as functions. */
export interface TestCase {
    name: string;
    /** The path under the base URL, or an absolute URL. */
    endpoint: string;
    /** Identifies the case in `dependsOn` and `state.completedCases`. Default: `name`. */
    operationId?: string;
    tags?: string | string[];
    /** The `operationId`s of cases that must pass before this one runs. */
    dependsOn?: string[];
    phase?: TestPhase;
    request?: TestRequest;
    response?: ExpectedResponse;
    /** The variant of each security scheme's `auth` hook to use, by scheme. `valid` is the default hook. */
    auth?: Record<string, string>;
    links?: TestLink[];
    /** A function, or the name of an entry in the config's `hooks`. */
    beforeSend?: BeforeSendHook | string;
    /** A function, or the name of an entry in the config's `hooks`. */
    postTest?: PostTestHook | string;
    captureFromLogs?: LogCapture;
    /**
     * Fresh values for this run: resolves `{{uuid}}`, `{{timestamp}}` and `{{shortId}}` in the request, and sets the body
     * fields named here by dotted path.
     */
    generate?: Record<string, GeneratorName>;
    /** Milliseconds to wait before sending. */
    delay?: number;
    /** Extra runs, one after the other. */
    repeat?: number;
    /** Extra simultaneous requests in each run. */
    bombard?: number;
    skip?: boolean;
    skipReason?: string;
    /** When any case has it, only those that do are run. */
    focus?: boolean;
    /** Milliseconds, over the run's `timeout`. */
    timeout?: number;
    /** Overrides the run's `recording` for this case. */
    recording?: RecordingMode;
}
export interface TestSuite {
    name?: string;
    setup?: TestCase[];
    tests: TestCase[];
    teardown?: TestCase[];
}
export interface AuthMutation {
    headers?: Record<string, string>;
    query?: Record<string, string>;
    cookies?: Record<string, string>;
    /** "include" sends the cookies an earlier case (a login, say) received. */
    credentials?: RequestInit["credentials"];
}
export interface AuthContext {
    schemeName: string;
    /** The Security Scheme Object, when the document has one by that name. */
    scheme: unknown;
    /** The Operation Object of a case made from the document. */
    operation?: Record<string, unknown>;
    method: string;
    /** The path template, or the endpoint of a case from a file. */
    path: string;
}
/** Supplies the credentials for a security scheme, right before a request is sent. */
export type AuthHook = (context: AuthContext) => AuthMutation | undefined | void | Promise<AuthMutation | undefined | void>;
export interface NegativeTestsConfig {
    enabled?: boolean;
    /** Default 20. */
    maxCasesPerOperation?: number;
    /** Operations with any of these tags never get negative cases. Default `["real-backend"]`. */
    excludeTags?: string[];
    /**
     * Also send each operation that requires credentials without them, with made-up ones, and with those of the
     * `insufficientScope` variant of an auth hook, if there is one. Default true.
     */
    auth?: boolean;
}
/** Caps the requests the server under test makes to a backend. The first rule that matches a URL applies. */
export interface OutboundThrottleRule {
    /** A substring of the URL, or a pattern. */
    match: string | RegExp;
    /** Requests per second. */
    rps: number;
    name?: string;
}
/** An operation constant from generated code. */
export interface TestOperation {
    operationId?: string;
    method: string;
    path: string;
    responses?: Record<string, unknown>;
}
export type TestOperations = Record<string, TestOperation>;
export type StorageType = "postgres" | "mysql" | "sqlite" | "d1" | "mongodb" | "dynamodb" | "redis";
/** A row, item, document or key, by column. */
export type StorageRow = Record<string, unknown>;
export interface StorageInitContext {
    /** Where the temporary database is. */
    url: string;
    /** What the server's environment gets for it. */
    env: Record<string, string>;
    /** Does what happens without an override. */
    runDefault(): Promise<void>;
}
export interface StorageVerifyContext extends StorageInitContext {
    /** All the data after the run, by table. */
    tables: Record<string, StorageRow[]>;
    results: TestResult[];
    /** False when only some of the cases ran: the default step then compares nothing. */
    isFullRun: boolean;
}
/** A temporary database that is made for a run, given to the server, and removed afterwards. */
export interface StorageConfig {
    type: StorageType;
    /** The database server. A database it names is left alone: the run makes its own. Not for sqlite and d1. */
    url?: string;
    /** For d1: the `database_id` in the Wrangler config. */
    databaseId?: string;
    /** A file, or a folder of them in order: SQL, or for dynamodb the input of CreateTable. */
    schemaPath?: string;
    /** The rows to start from, as YAML. */
    beforePath?: string;
    /** The rows to expect after a full run, as YAML. Recorded when the file does not exist. */
    afterPath?: string;
    /** The variable that gets the URL, or a function that makes all variables from the default ones. */
    env?: string | ((defaults: Record<string, string>) => Record<string, string>);
    /** What `afterPath` leaves out: `table`, or the values of `table.column` or `*.column`. */
    ignore?: string[];
    /** Replaces the step that fills the database, or extends it by calling `runDefault`. */
    init?: (context: StorageInitContext) => void | Promise<void>;
    /** Replaces the step that checks the data, or extends it by calling `runDefault`. Throws to fail the run. */
    verify?: (context: StorageVerifyContext) => void | Promise<void>;
}
export interface TestConfig extends RecordingBehaviorOptions {
    /** Where the API is. A path in it is a prefix of every endpoint. */
    baseUrl?: string;
    /** Where test suites are. The command looks in `./test` by default; `runTests` looks nowhere unless told. */
    testDir?: string;
    /** A regular expression for the paths of test suites. Default `\.spectest\.`. */
    filePattern?: string;
    /** Make cases from the OpenAPI document. Default true; false uses it only for the coverage report. */
    generateCases?: boolean;
    /** Make up the example values a document leaves out, from their schemas. Default false. */
    synthesizeExamples?: boolean;
    /** Generated operations (`serverOperations`), to validate responses with their Zod schemas. */
    operations?: TestOperations | (() => TestOperations | Promise<TestOperations>);
    /** Starts the server under test, without a shell. Nothing is started when absent. */
    startCmd?: string;
    /** Runs before `startCmd`. */
    buildCmd?: string;
    /** What to do when `baseUrl` already answers before `startCmd` has run. Default "reuse". */
    runningServer?: RunningServerMode;
    /** Milliseconds. Default 30000. */
    serverStartupTimeout?: number;
    /** Milliseconds. Default 250. */
    serverHealthCheckInterval?: number;
    /** Run only cases with one of these tags. */
    tags?: string[];
    /** Run only cases whose name matches this regular expression. `happy` and `failures` are special. */
    filter?: string;
    /** Run only cases that expect a 2xx status. */
    happy?: boolean;
    /** Shuffle the cases. */
    randomize?: boolean;
    /** Requests per second. Default: no limit. */
    rps?: number;
    /** Milliseconds per request. Default 60000. */
    timeout?: number;
    /** Where to write what each case sent and received, as JSON. `filter: "failures"` reads it. */
    snapshotFile?: string;
    userAgent?: string;
    /**
     * Credentials by security scheme: a hook, or a hook for each variant. `valid` is the default one. Negative tests use
     * `invalid` in place of made-up credentials, and `insufficientScope` for valid ones without the scopes.
     */
    auth?: Record<string, AuthHook | Record<string, AuthHook>>;
    /** Hooks for cases and `x-spectest` to name. */
    hooks?: Record<string, TestHooks>;
    negativeTests?: NegativeTestsConfig;
    /** The entry of the document's `servers` whose path prefixes every endpoint, by URL or index. */
    openapiServer?: string | number;
    /** Print which operations were tested. */
    coverageReport?: boolean;
    /** Write that report here instead of printing it. */
    coverageReportFile?: string;
    /** Records or replays the requests the server under test makes. Default "off". */
    recording?: RecordingMode;
    /** Default `.spectest/cassette.json`. */
    recordingFile?: string;
    outboundThrottle?: OutboundThrottleRule[];
    /** The databases of the server that `startCmd` starts, by a name of your choice. */
    storage?: Record<string, StorageConfig>;
    /** Run one case at a time, to tell which one made each difference in stored data. */
    traceStorage?: boolean;
}
/**
 * - `skipped`: on purpose, or for want of an example or credentials (see `error`).
 * - `failed-precondition`: a case it depends on did not pass.
 */
export type TestStatus = "passed" | "failed" | "skipped" | "failed-precondition" | "cancelled";
export interface TestResult {
    status: TestStatus;
    /** Why the case did not pass. */
    error?: string;
    testName: string;
    operationId: string;
    suiteName: string;
    /** Counts the runs that `repeat` and `bombard` add, from 0. */
    attempt: number;
    /** Milliseconds. */
    latency: number;
    requestId: string | null;
    timedOut?: boolean;
    request?: OutgoingRequest;
    response?: {
        status: number;
        headers: Record<string, string>;
        data: unknown;
    };
    /** What `generate` made, for `$generated.<key>`. */
    generatedValues?: Record<string, string>;
    /** For a failure: what the server printed that mentions the request ID. */
    logs?: ServerLog[];
}
