import { openApiNodes, resolvePointer } from "./json.js";
import { getSchemas, isSupportedOpenApiVersion } from "./core.js";
import { asRecord, escapePointer, sanitizeIdentifier, unescapePointer } from "./emit.js";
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
export function visitSchemas(document, visit) {
    const stack = [
        { value: asRecord(document.components)?.schemas, path: "#/components/schemas", kind: "map" },
        { value: document.$defs, path: "#/$defs", kind: "map" },
    ];
    for (const { kind, value, path } of openApiNodes(document)) {
        if (kind === "contentOwner" || kind === "media") {
            stack.push({ value: value.schema, path: `${path}/schema`, kind: "schema" });
        }
        if (kind === "media") {
            stack.push({ value: value.itemSchema, path: `${path}/itemSchema`, kind: "schema" });
        }
    }
    while (stack.length) {
        const { value, path, kind } = stack.pop();
        if (!value || typeof value !== "object") {
            continue;
        }
        if (kind === "schema" && !Array.isArray(value)) {
            visit(value, path);
        }
        for (const [key, child] of Object.entries(value)) {
            if (!child || typeof child !== "object") {
                continue;
            }
            let next;
            if (kind === "map") {
                next = "schema";
            }
            else if (schemaMaps.has(key)) {
                next = "map";
            }
            else if (schemaFields.has(key)) {
                next = "schema";
            }
            else {
                continue;
            }
            stack.push({ value: child, path: `${path}/${escapePointer(key)}`, kind: next });
        }
    }
}
// Give each target a single component identity before pruning and computing the cycle graph.
export function hoistReferences(document, diagnostics) {
    if (!isSupportedOpenApiVersion(document.openapi)) {
        return document;
    }
    const anchors = new Map();
    const references = new Set();
    visitSchemas(document, (schema, path) => {
        if (typeof schema.$anchor === "string") {
            const anchor = `#${schema.$anchor}`;
            if (anchors.has(anchor)) {
                diagnostics.push({ level: "error", code: "invalid.ref", path, message: `Duplicate anchor ${anchor}.` });
            }
            anchors.set(anchor, path);
        }
        if (typeof schema.$ref === "string" &&
            schema.$ref.startsWith("#") &&
            !/^#\/components\/schemas\/[^/%]+$/.test(schema.$ref)) {
            references.add(schema.$ref);
        }
    });
    if (!references.size) {
        return document;
    }
    const copy = structuredClone(document);
    const schemas = { ...getSchemas(copy) };
    const targets = new Map();
    const rewrites = new Map();
    for (const ref of [...references].sort()) {
        let pointer;
        try {
            pointer = decodeURIComponent(ref);
        }
        catch {
            continue; // Leave a malformed pointer for the ordinary missing reference diagnostic.
        }
        pointer = anchors.get(pointer) ?? pointer;
        if (/^#\/components\/schemas\/[^/]+$/.test(pointer)) {
            rewrites.set(ref, pointer);
            continue;
        }
        const target = pointer === "#" ? undefined : resolvePointer(copy, pointer);
        if (!asRecord(target) && typeof target !== "boolean") {
            continue;
        }
        if (!targets.has(pointer)) {
            const base = sanitizeIdentifier(pointer
                .replace(/^#\/components\/schemas\//, "")
                .replaceAll("$defs/", "")
                .split("/")
                .map(unescapePointer)
                .join("_"));
            let name = base;
            for (let i = 2; Object.hasOwn(schemas, name); i++) {
                name = `${base}_${i}`;
            }
            schemas[name] = target;
            targets.set(pointer, prefix + escapePointer(name));
        }
        rewrites.set(ref, targets.get(pointer));
    }
    visitSchemas(copy, (schema) => {
        if (typeof schema.$ref === "string") {
            schema.$ref = rewrites.get(schema.$ref) ?? schema.$ref;
        }
    });
    return { ...copy, components: { ...asRecord(copy.components), schemas } };
}
