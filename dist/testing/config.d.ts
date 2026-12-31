import type { TestConfig } from "./types.js";
/** Checks the values of the options a run was given. */
export declare function checkTestOptions(options: TestConfig, label?: string): void;
/** Checks the `test` option of a config file, where an unknown key is usually a typo. */
export declare function checkTestConfig(value: unknown, label: string): TestConfig;
