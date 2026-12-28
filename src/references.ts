import { getSchemas, isSupportedOpenApiVersion } from "./core.js";
import type { ConversionDiagnostic } from "./diagnostics.js";
import { asRecord, escapePointer, sanitizeIdentifier, unescapePointer } from "./emit.js";

type ObjectMap = Record<string, unknown>;
const prefix = "#/components/schemas/";
const schemaMaps = new Set([
  "properties",
  "patternProperties",
  "dependentSchemas",
  "$defs",
  "definitions",
  "allOf",
  "anyOf",
  "oneOf",
  "prefixItems",
]);
const schemaFields = new Set([
  "items",
  "additionalProperties",
  "contains",
  "propertyNames",
  "if",
  "then",
  "else",
  "not",
  "contentSchema",
  "unevaluatedProperties",
  "unevaluatedItems",
]);

/** Visit schema positions only. Literal objects in examples, defaults and extensions can contain $ref too. */
function visitSchemas(document: ObjectMap, visit: (schema: ObjectMap, path: string) => void): void {
  interface Node {
    value: unknown;
    path: string;
    kind: "schema" | "map" | "document";
  }
  const stack: Node[] = [{ value: document, path: "#", kind: "document" }];
  while (stack.length) {
    const { value, path, kind } = stack.pop()!;
    if (!value || typeof value !== "object") {
      continue;
    }
    if (kind === "schema" && !Array.isArray(value)) {
      visit(value as ObjectMap, path);
    }
    for (const [key, child] of Object.entries(value)) {
      if (!child || typeof child !== "object") {
        continue;
      }
      let next: Node["kind"];
      if (kind === "map") {
        next = "schema";
      } else if (kind === "schema") {
        if (schemaMaps.has(key)) {
          next = "map";
        } else if (schemaFields.has(key)) {
          next = "schema";
        } else {
          continue;
        }
      } else if ((path === "#/components" && key === "schemas") || (path === "#" && key === "$defs")) {
        next = "map";
      } else if (key === "schema" || key === "itemSchema") {
        next = "schema";
      } else if (key === "example" || key === "examples" || key.startsWith("x-")) {
        continue;
      } else {
        next = "document";
      }
      stack.push({ value: child, path: `${path}/${escapePointer(key)}`, kind: next });
    }
  }
}

function pointerTarget(document: ObjectMap, pointer: string): unknown {
  if (!pointer.startsWith("#/")) {
    return undefined;
  }
  let value: unknown = document;
  for (const part of pointer.slice(2).split("/")) {
    const key = unescapePointer(part);
    if (!value || typeof value !== "object" || !Object.hasOwn(value, key)) {
      return undefined;
    }
    value = (value as ObjectMap)[key];
  }
  return value;
}

// Give each target a single component identity before pruning and computing the cycle graph.
export function hoistReferences(document: ObjectMap, diagnostics: ConversionDiagnostic[]): ObjectMap {
  if (!isSupportedOpenApiVersion(document.openapi)) {
    return document;
  }
  const anchors = new Map<string, string>();
  const references = new Set<string>();
  visitSchemas(document, (schema, path) => {
    if (typeof schema.$anchor === "string") {
      const anchor = `#${schema.$anchor}`;
      if (anchors.has(anchor)) {
        diagnostics.push({ level: "error", code: "invalid.ref", path, message: `Duplicate anchor ${anchor}.` });
      }
      anchors.set(anchor, path);
    }
    if (
      typeof schema.$ref === "string" &&
      schema.$ref.startsWith("#") &&
      !/^#\/components\/schemas\/[^/%]+$/.test(schema.$ref)
    ) {
      references.add(schema.$ref);
    }
  });
  if (!references.size) {
    return document;
  }
  const copy = structuredClone(document);
  const schemas = { ...getSchemas(copy) };
  const targets = new Map<string, string>();
  const rewrites = new Map<string, string>();
  for (const ref of [...references].sort()) {
    let pointer: string;
    try {
      pointer = decodeURIComponent(ref);
    } catch {
      continue; // Leave a malformed pointer for the ordinary missing reference diagnostic.
    }
    pointer = anchors.get(pointer) ?? pointer;
    if (/^#\/components\/schemas\/[^/]+$/.test(pointer)) {
      rewrites.set(ref, pointer);
      continue;
    }
    const target = pointerTarget(copy, pointer);
    if (!asRecord(target) && typeof target !== "boolean") {
      continue;
    }
    if (!targets.has(pointer)) {
      const base = sanitizeIdentifier(
        pointer
          .replace(/^#\/components\/schemas\//, "")
          .replaceAll("$defs/", "")
          .split("/")
          .map(unescapePointer)
          .join("_"),
      );
      let name = base;
      for (let i = 2; Object.hasOwn(schemas, name); i++) {
        name = `${base}_${i}`;
      }
      schemas[name] = target;
      targets.set(pointer, prefix + escapePointer(name));
    }
    rewrites.set(ref, targets.get(pointer)!);
  }
  visitSchemas(copy, (schema) => {
    if (typeof schema.$ref === "string") {
      schema.$ref = rewrites.get(schema.$ref) ?? schema.$ref;
    }
  });
  return { ...copy, components: { ...asRecord(copy.components), schemas } };
}
