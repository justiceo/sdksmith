import { type Database } from "./database.js";
export declare function openMongodb(url: string, storage: string): Promise<Database>;
