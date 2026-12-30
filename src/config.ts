import type { ConvertOpenApiToZodOptions } from "./core.js";
import { asRecord } from "./emit.js";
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
export function defineConfig(config: SdksmithConfig): SdksmithConfig {
  return config;
}

// Every key a config may have. A Record over the interface's keys, so adding an option without listing it here does
// not compile.
const configKeys: Record<keyof SdksmithConfig, true> = {
  input: true,
  output: true,
  singleFile: true,
  outputFile: true,
  bundle: true,
  overlays: true,
  failOnWarning: true,
  lint: true,
  diff: true,
  test: true,
  outputMode: true,
  outputFileName: true,
  schemaNamePrefix: true,
  schemaNameSuffix: true,
  operationNamePrefix: true,
  operationNameSuffix: true,
  includeInferredTypes: true,
  includeRouteMap: true,
  includeClient: true,
  includeClientIndex: true,
  includeServer: true,
  includeServerExamples: true,
  includeMcp: true,
  includeServerAuth: true,
  includeMcpWorker: true,
  includeMcpOauth: true,
  clientValidation: true,
  includeDescriptions: true,
  pureAnnotations: true,
  includeTags: true,
  excludeTags: true,
  operationIds: true,
  onlyMcp: true,
  includeOperationTypes: true,
  includeSecurityValidators: true,
  includeDocumentMetadata: true,
  strictObjects: true,
  mediaTypes: true,
  includeInternal: true,
  includeDeprecated: true,
  includeDefaultValues: true,
  onUnsupported: true,
  customFormats: true,
};

/** Checks what a config file exported: an object with no option this version does not know (a typo, usually). */
export function checkConfig(value: unknown, label: string): SdksmithConfig {
  const config = asRecord(value);
  if (!config) {
    throw new Error(`${label} must export an object of options.`);
  }
  const unknown = Object.keys(config).filter((key) => !Object.hasOwn(configKeys, key));
  if (unknown.length > 0) {
    throw new Error(`${label} has options sdksmith does not know: ${unknown.join(", ")}.`);
  }
  for (const key of ["input", "output", "outputFile", "bundle"] as const) {
    if (config[key] !== undefined && typeof config[key] !== "string") {
      throw new Error(`${label}: ${key} must be a string.`);
    }
  }
  const { overlays } = config;
  if (overlays !== undefined && !(Array.isArray(overlays) && overlays.every((file) => typeof file === "string"))) {
    throw new Error(`${label}: overlays must be a list of file paths.`);
  }
  return config as SdksmithConfig;
}
