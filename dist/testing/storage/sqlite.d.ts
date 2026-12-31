import { type Database } from "./database.js";
export declare function openSqlite(): Promise<Database>;
/** The SQLite file in which `wrangler dev --persist-to <folder>` keeps a D1 database. */
export declare function openD1(databaseId: string): Promise<Database>;
