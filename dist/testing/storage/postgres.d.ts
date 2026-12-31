import { type Database } from "./database.js";
export declare function openPostgres(url: string, storage: string): Promise<Database>;
