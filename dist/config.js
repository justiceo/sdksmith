import { asRecord } from "./emit.js";
/** Types a config file's default export. */
export function defineConfig(config) {
    return config;
}
// Every key a config may have. A Record over the interface's keys, so adding an option without listing it here does
// not compile.
const configKeys = {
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
export function checkConfig(value, label) {
    const config = asRecord(value);
    if (!config) {
        throw new Error(`${label} must export an object of options.`);
    }
    const unknown = Object.keys(config).filter((key) => !Object.hasOwn(configKeys, key));
    if (unknown.length > 0) {
        throw new Error(`${label} has options sdksmith does not know: ${unknown.join(", ")}.`);
    }
    for (const key of ["input", "output", "outputFile", "bundle"]) {
        if (config[key] !== undefined && typeof config[key] !== "string") {
            throw new Error(`${label}: ${key} must be a string.`);
        }
    }
    const { overlays } = config;
    if (overlays !== undefined && !(Array.isArray(overlays) && overlays.every((file) => typeof file === "string"))) {
        throw new Error(`${label}: overlays must be a list of file paths.`);
    }
    return config;
}
