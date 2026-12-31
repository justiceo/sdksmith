import { type RecordingRedact } from "../recordings/redact.js";
import type { TestResult } from "./types.js";
/** Writes what each case sent and received. Secrets are redacted as they are in recordings. */
export declare function writeSnapshot(file: string, results: TestResult[], redact: RecordingRedact | undefined): Promise<void>;
