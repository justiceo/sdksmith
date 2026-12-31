import type { ConvertOpenApiToZodOptions } from "./core.js";
import type { LintRules } from "./lint.js";
import type { TestConfig } from "./testing/types.js";
/**
 * What `sdksmith.config.*` exports by default: the library's options, plus where the document is and where the output
 * goes. Paths are relative to the config file. A flag on the command line overrides its option here.
 */
export interface SdksmithConfig extends ConvertOpenApiToZodOptions {
    /** The OpenAPI file, or a directory whose OpenAPI files are joined into one document. */
    input?: string;
    /** Directory for generated files. */
    output?: string;
    /** One generated file instead of three: `outputMode: "singleFile"`. */
    singleFile?: boolean;
    /** That file's name: `outputFileName`. */
    outputFile?: string;
    /** A file to write the whole document to, joined, as JSON. */
    bundle?: string;
    /** Overlay files (Overlay Specification 1.x) to apply to the document, in this order, before anything reads it. */
    overlays?: string[];
    /** Exit non-zero when generation emits warnings. */
    failOnWarning?: boolean;
    /** The rules `sdksmith lint` checks. */
    lint?: LintRules;
    diff?: {
        /** The document `sdksmith diff` compares against, when `--base` is not given. */
        base?: string;
        /** Breaking changes that are accepted: a change code, optionally `@` a JSON pointer prefix. */
        allow?: string[];
    };
    /** How `sdksmith test` runs. */
    test?: TestConfig;
}
/** Types a config file's default export. */
export declare function defineConfig(config: SdksmithConfig): SdksmithConfig;
/** Checks what a config file exported: an object with no option this version does not know (a typo, usually). */
export declare function checkConfig(value: unknown, label: string): SdksmithConfig;
