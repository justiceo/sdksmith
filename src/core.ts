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
  includeServer?: boolean;
  includeMcp?: boolean;
  includeMcpWorker?: boolean;
  includeOperationTypes?: boolean;
  includeSecurityValidators?: boolean;
  includeDocumentMetadata?: boolean;
  strictObjects?: boolean;
  mediaTypes?: string[];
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
  | "literal"
  | "oneOf"
  | "uniqueItems"
  | "propertyNames"
  | "patternProperties"
  | "contains"
  | "conditional"
  | "dependentRequired"
  | "dependentSchemas";
export interface NameMaps {
  schemaNames: Map<string, string>;
  typeNames: Map<string, string>;
  operationNames: Map<string, string>;
  order: Map<string, number>;
}

export const httpMethods = ["get", "put", "post", "delete", "options", "head", "patch", "trace"] as const;
export type HttpMethod = (typeof httpMethods)[number];

export function openApiDialect(value: unknown): SchemaDialect {
  if (typeof value === "string" && value.startsWith("3.0.")) {
    return "3.0";
  }
  if (typeof value === "string" && value.startsWith("3.1.")) {
    return "3.1";
  }
  return "unknown";
}

// Mutable, shared-by-reference across every recursive convertSchema call in a single
// top-level conversion (shallow-copied ConvertContexts all point at the same object),
// so it tracks live recursion depth rather than depth-at-branch-point.
interface DepthTracker {
  current: number;
}

// A schema graph this deep either has a modeling problem or is adversarial input;
// either way we'd rather emit a diagnostic than let the process stack-overflow.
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
    includeServer: options.includeServer ?? false,
    includeMcp: options.includeMcp ?? false,
    includeMcpWorker: options.includeMcpWorker ?? false,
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
  return typeof value === "string" && (value.startsWith("3.0.") || value.startsWith("3.1."));
}
