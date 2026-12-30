import type { ConversionDiagnostic } from "./diagnostics.js";
import { asRecord } from "./emit.js";

export interface ConvertOpenApiToZodOptions {
  outputMode?: "singleFile" | "multiFile";
  outputFileName?: string;
  schemaNamePrefix?: string;
  schemaNameSuffix?: string;
  operationNamePrefix?: string;
  operationNameSuffix?: string;
  includeInferredTypes?: boolean;
  includeRouteMap?: boolean;
  includeClient?: boolean;
  /** Emit api/client.md: the client's functions, one line each, for a coding agent to find and call. Implies includeClient. */
  includeClientIndex?: boolean;
  includeServer?: boolean;
  /** With includeServer: emit an example request and response per operation, for inject() and mock. Default true. */
  includeServerExamples?: boolean;
  /** Emit api/server-auth.ts: ready-made verifiers (API key, basic, cookie, JWT) for the server's `security`. Implies includeServer. */
  includeServerAuth?: boolean;
  includeMcp?: boolean;
  includeMcpWorker?: boolean;
  /** Emit api/mcp-oauth.ts, an OAuth 2.1 authorization server for MCP clients (claude.ai, ChatGPT, Gemini). */
  includeMcpOauth?: boolean;
  /** "none" emits a client that validates nothing at runtime and imports no schemas, for small browser bundles. */
  clientValidation?: "full" | "none";
  /** Carry OpenAPI `description`s into the Zod schemas (`.describe()`), and so into MCP tool schemas. */
  includeDescriptions?: boolean;
  /** Mark generated constants `@__PURE__` so bundlers drop the ones a program doesn't use. */
  pureAnnotations?: boolean;
  /** Keep only operations with one of these tags. */
  includeTags?: string[];
  /** Drop operations with any of these tags. */
  excludeTags?: string[];
  /** Keep only these operations (by operationId). */
  operationIds?: string[];
  /** Keep only operations that get an MCP tool (x-mcp). */
  onlyMcp?: boolean;
  includeOperationTypes?: boolean;
  includeSecurityValidators?: boolean;
  includeDocumentMetadata?: boolean;
  strictObjects?: boolean;
  mediaTypes?: string[];
  /** Include x-internal paths, operations, parameters and schemas. Defaults to true. */
  includeInternal?: boolean;
  includeDeprecated?: boolean;
  includeDefaultValues?: boolean;
  onUnsupported?: "warn" | "error";
  customFormats?: Record<string, CustomFormat>;
}

export interface CustomFormat {
  module: string;
  import: string;
}

export type ResolvedOptions = Required<ConvertOpenApiToZodOptions>;
export type SchemaMap = Record<string, unknown>;
export type SchemaDialect = "3.0" | "3.1" | "unknown";
export type HelperName =
  | "cel"
  | "literal"
  | "oneOf"
  | "discriminator"
  | "uniqueItems"
  | "propertyNames"
  | "patternProperties"
  | "contains"
  | "conditional"
  | "dependentRequired"
  | "dependentSchemas";
export interface NameMaps {
  enums: Map<object, { name?: string; description: string }>;
  schemaNames: Map<string, string>;
  typeNames: Map<string, string>;
  operationNames: Map<string, string>;
  order: Map<string, number>;
}

const httpMethods = ["get", "put", "post", "delete", "options", "head", "patch", "trace", "query"];
export type HttpMethod = string;
export const fixedMethodPattern = `/^(${httpMethods.join("|")})$/`;

/** Fixed methods use OpenAPI field names. Additional methods keep their wire spelling. */
export function* operationEntries(pathItem: Record<string, unknown>) {
  for (const method of httpMethods) {
    const operation = asRecord(pathItem[method]);
    if (operation) {
      yield { method, operation, segments: [method] };
    }
  }
  const additional = asRecord(pathItem.additionalOperations) ?? {};
  for (const method of Object.keys(additional).sort()) {
    const operation = asRecord(additional[method]);
    if (operation && !httpMethods.includes(method.toLowerCase())) {
      yield { method, operation, segments: ["additionalOperations", method] };
    }
  }
}

// 3.2 keeps 3.1's JSON Schema dialect.
const dialectByVersionPrefix: Record<string, SchemaDialect> = { "3.0.": "3.0", "3.1.": "3.1", "3.2.": "3.1" };

export function openApiDialect(value: unknown): SchemaDialect {
  const prefix = Object.keys(dialectByVersionPrefix).find(
    (versionPrefix) => typeof value === "string" && value.startsWith(versionPrefix),
  );
  return prefix ? dialectByVersionPrefix[prefix]! : "unknown";
}

// Shared by every shallow-copied ConvertContext of one conversion, so it tracks live recursion depth.
interface DepthTracker {
  current: number;
}

// Deeper schemas get a diagnostic instead of overflowing the stack.
export const MAX_SCHEMA_DEPTH = 300;

export interface ConvertContext {
  path: string;
  componentName?: string;
  schemas: SchemaMap;
  names: NameMaps;
  cycles: Set<string>;
  dialect: SchemaDialect;
  helpers: Set<HelperName>;
  customFormatsUsed: Set<string>;
  diagnostics: ConversionDiagnostic[];
  options: ResolvedOptions;
  inProperty: boolean;
  depth: DepthTracker;
}

export function resolveOptions(options: ConvertOpenApiToZodOptions): ResolvedOptions {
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
    includeClientIndex: options.includeClientIndex ?? false,
    includeServer: options.includeServer ?? false,
    includeServerExamples: options.includeServerExamples ?? true,
    includeMcp: options.includeMcp ?? false,
    includeServerAuth: options.includeServerAuth ?? false,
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
    includeInternal: options.includeInternal ?? true,
    includeDeprecated: options.includeDeprecated ?? true,
    includeDefaultValues: options.includeDefaultValues ?? false,
    onUnsupported: options.onUnsupported ?? "warn",
    customFormats: options.customFormats ?? {},
  };
}

export function getSchemas(documentObject: Record<string, unknown> | undefined): SchemaMap {
  const components = asRecord(documentObject?.components);
  const schemas = asRecord(components?.schemas);
  return schemas ?? {};
}

export interface SharedContext {
  components: Record<string, unknown>;
  schemas: SchemaMap;
  names: NameMaps;
  cycles: Set<string>;
  dialect: SchemaDialect;
  helpers: Set<HelperName>;
  customFormatsUsed: Set<string>;
  diagnostics: ConversionDiagnostic[];
  options: ResolvedOptions;
  reusableNames?: ReusableNames;
}

interface ReusableNames {
  parameterNames: Map<string, string>;
  requestBodyNames: Map<string, string>;
  responseNames: Map<string, string>;
  headerNames: Map<string, string>;
  securityNames: Map<string, string>;
}

export type ReusableResult = {
  lines: string[];
} & ReusableNames;

export function isSupportedOpenApiVersion(value: unknown): boolean {
  return openApiDialect(value) !== "unknown";
}
