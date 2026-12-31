import type { RecordingMode } from "../recordings/index.js";
import type { BeforeSendHook, PostTestHook, TestCase } from "./types.js";
/** Runs only these cases. */
export declare function focus(tests: TestCase[]): TestCase[];
export declare function skip(tests: TestCase[], skipReason?: string): TestCase[];
/** Runs these cases before all others. */
export declare function setup(tests: TestCase[]): TestCase[];
/** Runs these cases after all others, even when those fail. */
export declare function teardown(tests: TestCase[]): TestCase[];
/** Waits before each case. */
export declare function delay(tests: TestCase[], milliseconds: number): TestCase[];
/** Runs each case that many more times, one after the other. */
export declare function repeat(tests: TestCase[], count: number): TestCase[];
/** Sends each request that many more times, all at once. */
export declare function bombard(tests: TestCase[], count: number): TestCase[];
/** Overrides the run's recording mode. */
export declare function recording(tests: TestCase[], mode: RecordingMode): TestCase[];
/** Runs hooks in order, each on the request the one before it left. */
export declare function composeBeforeSend(...hooks: BeforeSendHook[]): BeforeSendHook;
/** Runs hooks in order. */
export declare function composePostTest(...hooks: PostTestHook[]): PostTestHook;
