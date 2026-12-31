import type { PlannedCase } from "./plan.js";
import { type SchemaValidator } from "./schema.js";
import type { ReceivedResponse } from "./types.js";
/** What is wrong with a response, or nothing. */
export declare function responseProblems(planned: PlannedCase, response: ReceivedResponse, validator: SchemaValidator): string[];
