import { type Database } from "./database.js";
export declare function openMysql(url: string, storage: string): Promise<Database>;
