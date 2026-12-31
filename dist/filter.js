import { openApiNodes, resolveMediaTypes, resolvePointer, listPathItems } from "./json.js";
import { operationEntries } from "./core.js";
import { diagnostic } from "./diagnostics.js";
import { asRecord, requirementSchemeNames, unescapePointer } from "./emit.js";
import { tagsOf } from "./extensions.js";
import { visitSchemas } from "./references.js";
import { operationMcpEnabled } from "./mcp.js";
const prunedKinds = ["schemas", "parameters", "requestBodies", "responses", "headers"];
const componentRefPattern = /^#\/components\/([^/]+)\/(.+)$/;
/** Keeps the selected operations, then drops the components none of them reaches. */
export function filterDocument(document, options, diagnostics) {
    const report = (path, ref, message) => diagnostics.push(diagnostic(ref.startsWith("#") ? "invalid.ref" : "unsupported.externalRef", message, path, options));
    document = resolveMediaTypes(document, report);
    document = {
        ...document,
        paths: Object.fromEntries(listPathItems(document, "paths", report)),
        webhooks: Object.fromEntries(listPathItems(document, "webhooks", report)),
    };
    options = withChildTags(document, options);
    if (!hasOperationFilter(options)) {
        return document;
    }
    const paths = asRecord(document.paths) ?? {};
    const keptPaths = {};
    const seenIds = new Set();
    const security = Array.isArray(document.security) ? [...document.security] : [];
    for (const [pathKey, value] of Object.entries(paths)) {
        const pathItem = asRecord(value);
        if (!pathItem) {
            continue;
        }
        const kept = { ...pathItem };
        let keptAny = false;
        if (pathItem.additionalOperations) {
            kept.additionalOperations = { ...asRecord(pathItem.additionalOperations) };
        }
        for (const { method, operation, segments } of operationEntries(pathItem)) {
            if (typeof operation.operationId === "string") {
                seenIds.add(operation.operationId);
            }
            if (keepOperation(document, pathItem, operation, options)) {
                keptAny = true;
                if (Array.isArray(operation.security)) {
                    security.push(...operation.security);
                }
            }
            else {
                delete (segments.length === 1 ? kept : asRecord(kept.additionalOperations))[method];
            }
        }
        if (keptAny) {
            keptPaths[pathKey] = kept;
        }
    }
    for (const id of options.operationIds) {
        if (!seenIds.has(id)) {
            diagnostics.push(diagnostic("filter.unknownOperation", `No operation has operationId "${id}".`, "#/paths", options));
        }
    }
    return { ...document, paths: keptPaths, components: prunedComponents(document, keptPaths, security, options) };
}
/** Including a tag includes the tags below it. */
export function withChildTags(document, options) {
    if (options.includeTags.length === 0 || !Array.isArray(document.tags)) {
        return options;
    }
    const included = new Set(options.includeTags);
    const children = new Map();
    for (const tag of document.tags) {
        const item = asRecord(tag);
        if (typeof item?.parent === "string" && typeof item.name === "string") {
            const list = children.get(item.parent) ?? [];
            list.push(item.name);
            children.set(item.parent, list);
        }
    }
    for (const name of included) {
        for (const child of children.get(name) ?? []) {
            included.add(child);
        }
    }
    return { ...options, includeTags: [...included] };
}
export function hasOperationFilter(options) {
    return (options.includeTags.length > 0 ||
        options.excludeTags.length > 0 ||
        options.operationIds.length > 0 ||
        options.onlyMcp);
}
export function keepOperation(document, pathItem, operation, options) {
    const tags = Array.isArray(operation.tags) ? operation.tags.filter((tag) => typeof tag === "string") : [];
    if (options.includeTags.length > 0 && !tags.some((tag) => options.includeTags.includes(tag))) {
        return false;
    }
    if (tags.some((tag) => options.excludeTags.includes(tag))) {
        return false;
    }
    if (options.operationIds.length > 0 &&
        !(typeof operation.operationId === "string" && options.operationIds.includes(operation.operationId))) {
        return false;
    }
    return !options.onlyMcp || operationMcpEnabled(document, pathItem, operation);
}
function prunedComponents(document, keptPaths, security, options) {
    const components = asRecord(document.components);
    if (!components) {
        return undefined;
    }
    const reached = new Map(prunedKinds.map((kind) => [kind, new Set()]));
    const stack = [keptPaths, document.webhooks];
    for (const item of Object.values(asRecord(document.webhooks) ?? {})) {
        for (const { operation } of operationEntries(asRecord(item) ?? {})) {
            const requirements = operation.security;
            if (Array.isArray(requirements)) {
                security.push(...requirements);
            }
        }
    }
    for (const [name, schema] of Object.entries(asRecord(components.schemas) ?? {})) {
        if (tagsOf(schema).some((tag) => options.includeTags.includes(tag))) {
            reached.get("schemas").add(name);
            stack.push(schema);
        }
    }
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
                stack.push(asRecord(components[kind])?.[name]);
            }
        }
        stack.push(...Object.values(object), ...discriminatorRefs(object));
    }
    const schemeNames = requirementSchemeNames(security);
    const result = { ...components };
    for (const kind of prunedKinds) {
        const collection = asRecord(components[kind]);
        if (collection) {
            result[kind] = Object.fromEntries(Object.entries(collection).filter(([name]) => reached.get(kind).has(name)));
        }
    }
    const schemes = asRecord(components.securitySchemes);
    if (schemes) {
        result.securitySchemes = Object.fromEntries(Object.entries(schemes).filter(([name]) => schemeNames.has(name)));
    }
    return result;
}
// Mapping values are refs or bare schema names; a schema may be reachable only through them.
function discriminatorRefs(object) {
    const mapping = asRecord(asRecord(object.discriminator)?.mapping) ?? {};
    return [...Object.values(mapping), asRecord(object.discriminator)?.defaultMapping]
        .filter((target) => typeof target === "string")
        .map((target) => ({ $ref: target.startsWith("#") ? target : `#/components/schemas/${target}` }));
}
/** Produce the public document before resolving references so private definitions cannot be hoisted. */
export function publicDocument(input) {
    const document = structuredClone(input);
    // Resolve against the original so deletion order cannot hide a private target.
    function internal(value) {
        let item = asRecord(value);
        const seen = new Set();
        while (item) {
            if (item["x-internal"] === true) {
                return true;
            }
            const ref = item.$ref;
            if (typeof ref !== "string" || seen.has(ref)) {
                break;
            }
            seen.add(ref);
            item = asRecord(resolvePointer(input, ref));
        }
        return false;
    }
    function removeInternal(map) {
        if (!map) {
            return;
        }
        for (const [key, value] of Object.entries(map)) {
            if (internal(value)) {
                delete map[key];
            }
        }
    }
    for (const { kind, value } of openApiNodes(document)) {
        if (kind === "paths" || kind === "callbacks") {
            removeInternal(value);
        }
        if (kind === "pathItem" || kind === "operation") {
            if (Array.isArray(value.parameters)) {
                value.parameters = value.parameters.filter((parameter) => !internal(parameter));
            }
        }
        if (kind === "pathItem") {
            for (const { method, operation, segments } of operationEntries(value)) {
                if (internal(operation)) {
                    delete (segments.length === 1 ? value : asRecord(value.additionalOperations))[method];
                }
            }
        }
    }
    const components = asRecord(document.components);
    removeInternal(asRecord(components?.parameters));
    // A public schema depending on a private schema must still report an unresolved reference.
    const schemas = asRecord(components?.schemas);
    if (schemas) {
        for (const [name, schema] of Object.entries(schemas)) {
            if (asRecord(schema)?.["x-internal"] === true) {
                delete schemas[name];
            }
        }
    }
    visitSchemas(document, (schema) => {
        for (const key of ["properties", "$defs"]) {
            const map = asRecord(schema[key]);
            if (!map) {
                continue;
            }
            for (const [name, child] of Object.entries(map)) {
                if (asRecord(child)?.["x-internal"] !== true) {
                    continue;
                }
                delete map[name];
                if (key === "properties" && Array.isArray(schema.required)) {
                    schema.required = schema.required.filter((field) => field !== name);
                }
            }
        }
    });
    return document;
}
