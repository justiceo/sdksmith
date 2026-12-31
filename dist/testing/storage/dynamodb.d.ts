import { type Database } from "./database.js";
/**
 * DynamoDB Local keeps separate data for each access key, so a new key is a new database. It does not check
 * signatures, which AWS does: this can only ever reach a local one.
 */
export declare function openDynamodb(url: string): Promise<Database>;
