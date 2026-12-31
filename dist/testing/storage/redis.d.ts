import { type Database } from "./database.js";
/** Redis has 16 numbered databases, unless it is set up otherwise. A run takes one that is empty. */
export declare function openRedis(url: string): Promise<Database>;
