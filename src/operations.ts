import { operationStreams, type StreamMap } from "./streams.js";
import { pointerTo } from "./json.js";
import { type ConvertedParameter, convertParameter, convertRequestBody, convertResponse } from "./components.js";
import type { HttpMethod, SharedContext } from "./core.js";
import { operationEntries } from "./core.js";
import { diagnostic } from "./diagnostics.js";
import {
  arrayExpression,
  arrayLiteral,
  asRecord,
  capitalize,
  escapePointer,
  literalObjectExpression,
  objectExpression,
  pureExpression,
  sanitizeIdentifier,
  uniqueName,
  zodObjectExpression,
} from "./emit.js";
import { type InputPlan, inputPlan, inputTypeExpression } from "./input.js";

export interface OperationEntry {
  exportName: string;
  operationId: string;
  method: HttpMethod;
  pathKey: string;
  pathItem: Record<string, unknown>;
  operation: Record<string, unknown>;
  operationPath: string;
  /** Effective security requirements (the operation's, else the document's). */
  security: unknown[];
  /** Documented response status keys ("200", "4XX", "default"). */
  statuses: string[];
  streams?: StreamMap;
  streamOnly: boolean;
  /** Emitted query/path serialization metadata, when any parameter has explicit serialization. */
  serialization?: string;
  /** Whether the operation declares an Idempotency-Key header, which makes any method safe to send again. */
  idempotencyKey: boolean;
  input: InputPlan;
}

export interface OperationsResult {
  lines: string[];
  exportNames: string[];
  entries: OperationEntry[];
}

export function convertOperations(
  documentObject: Record<string, unknown> | undefined,
  shared: SharedContext & { securityNames: Map<string, string> },
  section: "paths" | "webhooks" = "paths",
  reservedNames: string[] = [],
): OperationsResult {
  const webhook = section === "webhooks";
  const paths = asRecord(documentObject?.[section]) ?? {};
  const globalSecurity = Array.isArray(documentObject?.security) ? documentObject.security : undefined;
  const lines: string[] = [];
  const exportNames: string[] = [];
  const entries: OperationEntry[] = [];
  const usedNames = new Map<string, number>(reservedNames.map((name) => [name, 1]));
  const schemaTypeNames = shared.options.includeInferredTypes ? [...shared.names.typeNames.values()] : [];
  const usedTypeNames = new Map<string, number>(schemaTypeNames.map((name) => [name, 1]));

  for (const pathKey of Object.keys(paths).sort()) {
    if (!webhook && !pathKey.startsWith("/")) {
      shared.diagnostics.push(
        diagnostic(
          "invalid.path",
          "Path keys must start with /.",
          `#/${section}/${escapePointer(pathKey)}`,
          shared.options,
        ),
      );
      continue;
    }
    const pathItem = asRecord(paths[pathKey]);
    if (!pathItem) {
      continue;
    }
    for (const { method, operation, segments } of operationEntries(pathItem)) {
      if (operation.deprecated === true && !shared.options.includeDeprecated) {
        continue;
      }
      const operationPath = pointerTo("#", section, pathKey, ...segments);
      const baseName =
        typeof operation.operationId === "string" && operation.operationId.length > 0
          ? operation.operationId
          : webhook
            ? `${method}${capitalize(pathKey)}`
            : derivedOperationId(method, pathKey, shared, operationPath);
      const exportName = uniqueName(
        sanitizeIdentifier(
          `${webhook ? "webhook_" : ""}${shared.options.operationNamePrefix}${baseName}${shared.options.operationNameSuffix}`,
        ),
        usedNames,
        `operations/${baseName}`,
        shared.diagnostics,
      );
      const {
        expression: request,
        parameters,
        serialization,
      } = convertOperationRequest(pathKey, pathItem, operation, operationPath, shared);
      const responses = convertOperationResponses(operation, operationPath, shared);
      const security = operation.security !== undefined ? operation.security : (globalSecurity ?? []);
      validateSecurityRequirements(security, `${operationPath}/security`, shared);
      const idempotencyKey = parameters.some(
        ({ location, name }) => location === "headers" && name === "idempotency-key",
      );
      const input = inputPlan(
        parameterNames(parameters, "params"),
        parameterNames(parameters, "query"),
        operation.requestBody,
        shared.components,
        shared.options.mediaTypes,
      );
      exportNames.push(exportName);
      entries.push({
        ...operationStreams(operation, shared),
        exportName,
        operationId: baseName,
        method,
        pathKey,
        pathItem,
        operation,
        operationPath,
        security: Array.isArray(security) ? security : [],
        statuses: Object.keys(asRecord(operation.responses) ?? {}).filter(isResponseStatus),
        serialization,
        idempotencyKey,
        input,
      });
      const tags = Array.isArray(operation.tags)
        ? Array.from(new Set(operation.tags.filter((tag): tag is string => typeof tag === "string"))).sort()
        : [];
      if (operation.callbacks !== undefined) {
        shared.diagnostics.push(
          diagnostic(
            "unsupported.callbacks",
            "Callbacks are not supported.",
            `${operationPath}/callbacks`,
            shared.options,
          ),
        );
      }
      const operationProperties: Record<string, string> = {
        operationId: JSON.stringify(baseName),
        method: JSON.stringify(method),
        path: JSON.stringify(pathKey),
      };
      if (shared.options.includeDefaultValues || tags.length > 0) {
        operationProperties.tags = arrayLiteral(tags.map((tag) => JSON.stringify(tag)));
      }
      if (shared.options.includeDefaultValues || operation.deprecated === true) {
        operationProperties.deprecated = operation.deprecated === true ? "true" : "false";
      }
      if (shared.options.includeDefaultValues || !Array.isArray(security) || security.length > 0) {
        operationProperties.security = literalObjectExpression(security, 0);
      }
      if (idempotencyKey) {
        operationProperties.idempotencyKey = "true";
      }
      operationProperties.request = request;
      operationProperties.responses = responses;
      if (typeof operation.summary === "string") {
        operationProperties.summary = JSON.stringify(operation.summary);
      }
      if (typeof operation.description === "string") {
        operationProperties.description = JSON.stringify(operation.description);
      }
      if (operation.externalDocs !== undefined) {
        operationProperties.externalDocs = literalObjectExpression(operation.externalDocs, 0);
      }
      lines.push("");
      lines.push(
        `export const ${exportName} = ${pureExpression(`${objectExpression(operationProperties, 0)} as const`, shared.options)};`,
      );
      if (shared.options.includeOperationTypes) {
        const typeBase = exportName.endsWith(shared.options.operationNameSuffix)
          ? exportName.slice(0, -shared.options.operationNameSuffix.length)
          : exportName;
        const typePrefix = typeBase.charAt(0).toUpperCase() + typeBase.slice(1);
        lines.push(`export type ${aliasName(typePrefix, "Request", shared)} = typeof ${exportName}.request;`);
        lines.push(`export type ${aliasName(typePrefix, "Responses", shared)} = typeof ${exportName}.responses;`);
        const inputTypeName = uniqueName(
          `${typePrefix}Input`,
          usedTypeNames,
          `operations/${baseName}`,
          shared.diagnostics,
        );
        lines.push(`/** Path parameters, query and body merged, as parsed. */`);
        lines.push(`export type ${inputTypeName} = ${inputTypeExpression(input, exportName)};`);
      }
    }
  }
  return { lines, exportNames, entries };
}

/**
 * In one file, an operation's alias shares its scope with the component types, and a component is often named like
 * it (`cartSync` taking a `CartSyncRequest`). The component keeps the plain name, since it is the one people import.
 */
function aliasName(typePrefix: string, suffix: "Request" | "Responses", shared: SharedContext): string {
  const name = `${typePrefix}${suffix}`;
  const taken =
    shared.options.outputMode === "singleFile" &&
    shared.options.includeInferredTypes &&
    [...shared.names.typeNames.values()].includes(name);
  return taken ? `${typePrefix}Operation${suffix}` : name;
}

function parameterNames(parameters: ConvertedParameter[], location: ConvertedParameter["location"]): string[] {
  return parameters
    .filter((parameter) => parameter.location === location)
    .flatMap((parameter) => parameter.queryFields ?? [parameter.name]);
}

function convertOperationRequest(
  pathKey: string,
  pathItem: Record<string, unknown>,
  operation: Record<string, unknown>,
  operationPath: string,
  shared: SharedContext,
): { expression: string; parameters: ConvertedParameter[]; serialization?: string } {
  const merged = new Map<string, ConvertedParameter>();
  const addParameter = (parameter: unknown, path: string): void => {
    const converted = convertParameter(parameter, path, shared);
    const key = `${converted.location}:${converted.name}`;
    if (
      converted.location === "query" &&
      [...merged.values()].some((item) => item.location === "query" && (item.queryFields || converted.queryFields))
    ) {
      shared.diagnostics.push(
        diagnostic(
          "invalid.parameter",
          "An operation can have one querystring parameter and no other query parameters.",
          path,
          shared.options,
        ),
      );
    }
    merged.set(key, converted);
  };
  if (Array.isArray(pathItem.parameters)) {
    pathItem.parameters.forEach((parameter, index) =>
      addParameter(parameter, `${operationPath}/../../parameters/${index}`),
    );
  }
  if (Array.isArray(operation.parameters)) {
    operation.parameters.forEach((parameter, index) => addParameter(parameter, `${operationPath}/parameters/${index}`));
  }

  const containers: Record<ConvertedParameter["location"], Record<string, string>> = {
    params: {},
    query: {},
    headers: {},
    cookies: {},
  };
  for (const parameter of Array.from(merged.values()).sort((a, b) =>
    `${a.location}:${a.name}`.localeCompare(`${b.location}:${b.name}`),
  )) {
    containers[parameter.location][parameter.name] = parameter.schema;
  }
  const serialization = Array.from(merged.values())
    .filter((parameter) => parameter.serialization !== undefined)
    .sort((a, b) => `${a.location}:${a.name}`.localeCompare(`${b.location}:${b.name}`))
    .map((parameter) => parameter.serialization!);

  validatePathParameters(pathKey, containers.params, operationPath, shared);
  const body =
    operation.requestBody === undefined
      ? "undefined"
      : convertRequestBody(operation.requestBody, `${operationPath}/requestBody`, shared);
  const querystring = [...merged.values()].find((item) => item.queryFields);
  const requestProperties: Record<string, string> = {};
  for (const key of ["params", "query", "headers", "cookies"] as const) {
    const expression = key === "query" && querystring ? querystring.schema : zodObjectExpression(containers[key]);
    if (shared.options.includeDefaultValues || expression !== "z.object({})") {
      requestProperties[key] = expression;
    }
  }
  if (shared.options.includeDefaultValues || body !== "undefined") {
    requestProperties.body = body;
  }
  const serializationExpression = serialization.length > 0 ? arrayExpression(serialization, 0) : undefined;
  if (serializationExpression) {
    requestProperties.serialization = serializationExpression;
  }
  return {
    expression: objectExpression(requestProperties, 0),
    parameters: Array.from(merged.values()),
    serialization: serializationExpression,
  };
}

function convertOperationResponses(
  operation: Record<string, unknown>,
  operationPath: string,
  shared: SharedContext,
): string {
  const responses = asRecord(operation.responses);
  if (!responses) {
    shared.diagnostics.push(
      diagnostic(
        "invalid.responses",
        "Operation responses must be an object.",
        `${operationPath}/responses`,
        shared.options,
      ),
    );
    return "{}";
  }
  const converted: Record<string, string> = {};
  for (const key of Object.keys(responses).sort(responseStatusCompare)) {
    if (!isResponseStatus(key)) {
      shared.diagnostics.push(
        diagnostic(
          "invalid.responseStatus",
          `Invalid response status "${key}".`,
          `${operationPath}/responses/${escapePointer(key)}`,
          shared.options,
        ),
      );
      continue;
    }
    converted[key] = convertResponse(responses[key], `${operationPath}/responses/${escapePointer(key)}`, shared);
  }
  return objectExpression(converted, 0);
}

function validatePathParameters(
  pathKey: string,
  params: Record<string, string>,
  operationPath: string,
  shared: SharedContext,
): void {
  const templateNames = Array.from(pathKey.matchAll(/\{([^}]+)\}/g)).map((match) => match[1]!);
  for (const name of templateNames) {
    if (params[name] === undefined) {
      shared.diagnostics.push(
        diagnostic("invalid.pathParameter", `Missing path parameter "${name}".`, operationPath, shared.options),
      );
    }
  }
  for (const name of Object.keys(params)) {
    if (!templateNames.includes(name)) {
      shared.diagnostics.push(
        diagnostic(
          "invalid.pathParameter",
          `Path parameter "${name}" is not used in the path template.`,
          operationPath,
          shared.options,
        ),
      );
    }
  }
}

function validateSecurityRequirements(
  security: unknown,
  path: string,
  shared: SharedContext & { securityNames: Map<string, string> },
): void {
  if (!Array.isArray(security)) {
    shared.diagnostics.push(
      diagnostic("invalid.securityScheme", "Security requirements must be an array.", path, shared.options),
    );
    return;
  }
  const securitySchemes = asRecord(shared.components.securitySchemes) ?? {};
  for (const [index, requirement] of security.entries()) {
    const object = asRecord(requirement);
    if (!object) {
      shared.diagnostics.push(
        diagnostic(
          "invalid.securityScheme",
          "Security requirement must be an object.",
          `${path}/${index}`,
          shared.options,
        ),
      );
      continue;
    }
    for (const name of Object.keys(object)) {
      if (!shared.securityNames.has(name)) {
        shared.diagnostics.push(
          diagnostic(
            "invalid.securityScheme",
            `Security scheme "${name}" was not found.`,
            `${path}/${index}/${escapePointer(name)}`,
            shared.options,
          ),
        );
        continue;
      }
      const scopes = object[name];
      if (!Array.isArray(scopes)) {
        shared.diagnostics.push(
          diagnostic(
            "invalid.securityScope",
            `Security scopes for "${name}" must be an array.`,
            `${path}/${index}/${escapePointer(name)}`,
            shared.options,
          ),
        );
        continue;
      }
      const scheme = asRecord(securitySchemes[name]);
      if (scheme?.type === "oauth2") {
        const knownScopes = oauth2Scopes(scheme);
        for (const [scopeIndex, scope] of scopes.entries()) {
          if (typeof scope !== "string" || !knownScopes.has(scope)) {
            shared.diagnostics.push(
              diagnostic(
                "invalid.securityScope",
                `Security scope "${String(scope)}" was not declared.`,
                `${path}/${index}/${escapePointer(name)}/${scopeIndex}`,
                shared.options,
              ),
            );
          }
        }
      }
    }
  }
}

function oauth2Scopes(scheme: Record<string, unknown>): Set<string> {
  const scopes = new Set<string>();
  const flows = asRecord(scheme.flows) ?? {};
  for (const flow of Object.values(flows)) {
    const flowObject = asRecord(flow);
    const flowScopes = asRecord(flowObject?.scopes);
    if (!flowScopes) {
      continue;
    }
    for (const scope of Object.keys(flowScopes)) {
      scopes.add(scope);
    }
  }
  return scopes;
}

function derivedOperationId(method: HttpMethod, pathKey: string, shared: SharedContext, path: string): string {
  shared.diagnostics.push(
    diagnostic(
      "ambiguous.operationId",
      "Operation is missing operationId; deriving a deterministic name.",
      path,
      shared.options,
    ),
  );
  const parts = pathKey.split(/[/{}/_-]+/).filter(Boolean);
  return `${method}${parts.map(capitalize).join("")}`;
}

function isResponseStatus(value: string): boolean {
  return value === "default" || /^[1-5][0-9][0-9]$/.test(value) || /^[1-5]XX$/.test(value);
}

function responseStatusCompare(left: string, right: string): number {
  if (left === "default") {
    return right === "default" ? 0 : 1;
  }
  if (right === "default") {
    return -1;
  }
  return left.localeCompare(right);
}
