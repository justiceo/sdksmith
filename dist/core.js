import { asRecord } from "./emit.js";
export const httpMethods = ["get", "put", "post", "delete", "options", "head", "patch", "trace"];
// 3.2 keeps 3.1's JSON Schema dialect.
const dialectByVersionPrefix = { "3.0.": "3.0", "3.1.": "3.1", "3.2.": "3.1" };
export function openApiDialect(value) {
    const prefix = Object.keys(dialectByVersionPrefix).find((versionPrefix) => typeof value === "string" && value.startsWith(versionPrefix));
    return prefix ? dialectByVersionPrefix[prefix] : "unknown";
}
// Deeper schemas get a diagnostic instead of overflowing the stack.
export const MAX_SCHEMA_DEPTH = 300;
export function resolveOptions(options) {
    return {
        outputMode: options.outputMode ?? "multiFile",
        outputFileName: options.outputFileName ?? "schemas.ts",
        schemaNamePrefix: options.schemaNamePrefix ?? "",
        schemaNameSuffix: options.schemaNameSuffix ?? "Schema",
        operationNamePrefix: options.operationNamePrefix ?? "",
        operationNameSuffix: options.operationNameSuffix ?? "Operation",
        includeInferredTypes: options.includeInferredTypes ?? true,
        includeRouteMap: options.includeRouteMap ?? true,
        includeClient: options.includeClient ?? false,
        includeServer: options.includeServer ?? false,
        includeServerExamples: options.includeServerExamples ?? true,
        includeMcp: options.includeMcp ?? false,
        includeMcpWorker: options.includeMcpWorker ?? false,
        includeMcpOauth: options.includeMcpOauth ?? false,
        clientValidation: options.clientValidation ?? "full",
        includeDescriptions: options.includeDescriptions ?? true,
        pureAnnotations: options.pureAnnotations ?? true,
        includeTags: options.includeTags ?? [],
        excludeTags: options.excludeTags ?? [],
        operationIds: options.operationIds ?? [],
        onlyMcp: options.onlyMcp ?? false,
        includeOperationTypes: options.includeOperationTypes ?? true,
        includeSecurityValidators: options.includeSecurityValidators ?? true,
        includeDocumentMetadata: options.includeDocumentMetadata ?? true,
        strictObjects: options.strictObjects ?? false,
        mediaTypes: options.mediaTypes ?? ["application/json"],
        includeDeprecated: options.includeDeprecated ?? true,
        includeDefaultValues: options.includeDefaultValues ?? false,
        onUnsupported: options.onUnsupported ?? "warn",
        customFormats: options.customFormats ?? {},
    };
}
export function getSchemas(documentObject) {
    const components = asRecord(documentObject?.components);
    const schemas = asRecord(components?.schemas);
    return schemas ?? {};
}
export function isSupportedOpenApiVersion(value) {
    return openApiDialect(value) !== "unknown";
}
