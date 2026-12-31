import type { TestSuite } from "./types.js";
/** The suite files under a folder, by path. */
export declare function findSuites(testDir: string, filePattern?: string): Promise<string[]>;
/** Finds the suite a user names: by path, by path under the test folder, or by its bare name anywhere in it. */
export declare function resolveSuite(name: string, testDir: string): Promise<string>;
/** Reads a suite: a list of cases, or an object with `tests`, `setup` and `teardown`. */
export declare function loadSuite(file: string): Promise<TestSuite & {
    name: string;
}>;
