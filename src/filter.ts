import { httpMethods, type ResolvedOptions } from "./core.js";
import { type ConversionDiagnostic, diagnostic } from "./diagnostics.js";
import { asRecord, requirementSchemeNames, unescapePointer } from "./emit.js";
import { operationMcpEnabled } from "./mcp.js";

const prunedKinds = ["schemas", "parameters", "requestBodies", "responses", "headers"] as const;
const componentRefPattern = /^#\/components\/([^/]+)\/(.+)$/;

/** Keeps the selected operations, then drops the components none of them reaches. */
export function filterDocument(
  document: Record<string, unknown>,
  options: ResolvedOptions,
  diagnostics: ConversionDiagnostic[],
): Record<string, unknown> {
  if (!hasOperationFilter(options)) {
    return document;
  }
  const paths = asRecord(document.paths) ?? {};
  const keptPaths: Record<string, unknown> = {};
  const seenIds = new Set<string>();
  const security: unknown[] = Array.isArray(document.security) ? [...document.security] : [];
  for (const [pathKey, value] of Object.entries(paths)) {
    const pathItem = asRecord(value);
    if (!pathItem) {
      continue;
    }
    const kept: Record<string, unknown> = { ...pathItem };
    let keptAny = false;
    for (const method of httpMethods) {
      const operation = asRecord(pathItem[method]);
      if (!operation) {
        continue;
      }
      if (typeof operation.operationId === "string") {
        seenIds.add(operation.operationId);
      }
      if (keepOperation(document, pathItem, operation, options)) {
        keptAny = true;
        if (Array.isArray(operation.security)) {
          security.push(...operation.security);
        }
      } else {
        delete kept[method];
      }
    }
    if (keptAny) {
      keptPaths[pathKey] = kept;
    }
  }
  for (const id of options.operationIds) {
    if (!seenIds.has(id)) {
      diagnostics.push(
        diagnostic("filter.unknownOperation", `No operation has operationId "${id}".`, "#/paths", options),
      );
    }
  }
  return { ...document, paths: keptPaths, components: prunedComponents(document, keptPaths, security) };
}

function hasOperationFilter(options: ResolvedOptions): boolean {
  return (
    options.includeTags.length > 0 ||
    options.excludeTags.length > 0 ||
    options.operationIds.length > 0 ||
    options.onlyMcp
  );
}

function keepOperation(
  document: Record<string, unknown>,
  pathItem: Record<string, unknown>,
  operation: Record<string, unknown>,
  options: ResolvedOptions,
): boolean {
  const tags = Array.isArray(operation.tags) ? operation.tags.filter((tag) => typeof tag === "string") : [];
  if (options.includeTags.length > 0 && !tags.some((tag) => options.includeTags.includes(tag))) {
    return false;
  }
  if (tags.some((tag) => options.excludeTags.includes(tag))) {
    return false;
  }
  if (
    options.operationIds.length > 0 &&
    !(typeof operation.operationId === "string" && options.operationIds.includes(operation.operationId))
  ) {
    return false;
  }
  return !options.onlyMcp || operationMcpEnabled(document, pathItem, operation);
}

function prunedComponents(
  document: Record<string, unknown>,
  keptPaths: Record<string, unknown>,
  security: unknown[],
): Record<string, unknown> | undefined {
  const components = asRecord(document.components);
  if (!components) {
    return undefined;
  }
  const reached = new Map<string, Set<string>>(prunedKinds.map((kind) => [kind, new Set<string>()]));
  const stack: unknown[] = [keptPaths];
  while (stack.length > 0) {
    const value = stack.pop();
    if (Array.isArray(value)) {
      stack.push(...value);
      continue;
    }
    const object = asRecord(value);
    if (!object) {
      continue;
    }
    const [, kind, escapedName] = typeof object.$ref === "string" ? (componentRefPattern.exec(object.$ref) ?? []) : [];
    const reachedNames = kind ? reached.get(kind) : undefined;
    if (reachedNames && escapedName !== undefined) {
      const name = unescapePointer(escapedName);
      if (!reachedNames.has(name)) {
        reachedNames.add(name);
        stack.push(asRecord(components[kind!])?.[name]);
      }
    }
    stack.push(...Object.values(object), ...discriminatorRefs(object));
  }

  const schemeNames = requirementSchemeNames(security);
  const result: Record<string, unknown> = { ...components };
  for (const kind of prunedKinds) {
    const collection = asRecord(components[kind]);
    if (collection) {
      result[kind] = Object.fromEntries(Object.entries(collection).filter(([name]) => reached.get(kind)!.has(name)));
    }
  }
  const schemes = asRecord(components.securitySchemes);
  if (schemes) {
    result.securitySchemes = Object.fromEntries(Object.entries(schemes).filter(([name]) => schemeNames.has(name)));
  }
  return result;
}

// Mapping values are refs or bare schema names; a schema may be reachable only through them.
function discriminatorRefs(object: Record<string, unknown>): { $ref: string }[] {
  const mapping = asRecord(asRecord(object.discriminator)?.mapping) ?? {};
  return Object.values(mapping)
    .filter((target): target is string => typeof target === "string")
    .map((target) => ({ $ref: target.startsWith("#") ? target : `#/components/schemas/${target}` }));
}
