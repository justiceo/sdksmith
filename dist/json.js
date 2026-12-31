import { operationEntries } from "./core.js";
import { asRecord, escapePointer, unescapePointer } from "./emit.js";
/** Structural equality of JSON values; the order of an object's keys does not count. */
export function jsonEqual(left, right) {
    if (left === right) {
        return true;
    }
    if (Array.isArray(left) || Array.isArray(right)) {
        return (Array.isArray(left) &&
            Array.isArray(right) &&
            left.length === right.length &&
            left.every((item, index) => jsonEqual(item, right[index])));
    }
    const leftObject = asRecord(left);
    const rightObject = asRecord(right);
    if (!leftObject || !rightObject) {
        return false;
    }
    const leftKeys = Object.keys(leftObject);
    return (leftKeys.length === Object.keys(rightObject).length &&
        leftKeys.every((key) => Object.hasOwn(rightObject, key) && jsonEqual(leftObject[key], rightObject[key])));
}
/** Extends a JSON pointer by path segments, escaping each. */
export function pointerTo(base, ...segments) {
    return segments.reduce((path, segment) => `${path}/${escapePointer(String(segment))}`, base);
}
/** The value a local JSON pointer ("#/components/schemas/Pet") names in a document, if there is one. */
export function resolvePointer(document, ref) {
    if (ref === "#") {
        return document;
    }
    if (!ref.startsWith("#/")) {
        return undefined;
    }
    let value = document;
    for (const segment of ref.slice(2).split("/")) {
        const key = unescapePointer(segment);
        if (Array.isArray(value)) {
            value = /^\d+$/.test(key) ? value[Number(key)] : undefined;
        }
        else {
            const object = asRecord(value);
            value = object && Object.hasOwn(object, key) ? object[key] : undefined;
        }
        if (value === undefined) {
            return undefined;
        }
    }
    return value;
}
/** The longest prefix of a pointer that `sources` has an entry for: who defined the value the pointer is inside. */
export function sourceOf(sources, path) {
    let prefix = path;
    while (prefix.length > 0) {
        const file = sources.get(prefix);
        if (file !== undefined) {
            return file;
        }
        const slash = prefix.lastIndexOf("/");
        if (slash < 0) {
            return undefined;
        }
        prefix = prefix.slice(0, slash);
    }
    return undefined;
}
/** Resolve local path item chains. Local siblings take precedence over referenced fields. */
export function listPathItems(document, section = "paths", report) {
    const items = [];
    for (const [name, value] of Object.entries(asRecord(document[section]) ?? {})) {
        let item = asRecord(value);
        const seen = new Set();
        while (item && typeof item.$ref === "string") {
            const { $ref, ...siblings } = item;
            const target = asRecord(resolvePointer(document, $ref));
            if (!target || seen.has($ref)) {
                const path = pointerTo("#", section, name, "$ref");
                const message = `${seen.has($ref) ? "Cyclic" : "Unresolved"} path item $ref at ${path} (${$ref}).`;
                if (!report) {
                    throw new Error(message);
                }
                report(path, $ref, message);
                item = undefined;
                break;
            }
            seen.add($ref);
            item = { ...target, ...siblings };
        }
        if (item) {
            items.push([name, item]);
        }
    }
    return items;
}
/** Walk structural OpenAPI fields only. Map entries may have arbitrary names, including x- headers. */
export function* openApiNodes(document) {
    const stack = [];
    function push(kind, raw, path) {
        const value = asRecord(raw);
        if (value) {
            stack.push({ kind, value, path });
        }
    }
    function entries(kind, map, path) {
        if (map && typeof map === "object") {
            for (const [key, value] of Object.entries(map)) {
                push(kind, value, pointerTo(path, key));
            }
        }
    }
    const components = asRecord(document.components);
    push("paths", document.paths, "#/paths");
    push("paths", document.webhooks, "#/webhooks");
    push("paths", components?.pathItems, "#/components/pathItems");
    push("callbacks", components?.callbacks, "#/components/callbacks");
    entries("media", components?.mediaTypes, "#/components/mediaTypes");
    for (const kind of ["headers", "parameters", "responses", "requestBodies"]) {
        entries("contentOwner", components?.[kind], `#/components/${kind}`);
    }
    const visited = new WeakSet();
    while (stack.length) {
        const node = stack.pop();
        if (visited.has(node.value)) {
            continue;
        }
        visited.add(node.value);
        yield node;
        const { kind, value, path } = node;
        switch (kind) {
            case "paths":
                entries("pathItem", value, path);
                break;
            case "callbacks":
                entries("paths", value, path);
                break;
            case "pathItem":
                entries("contentOwner", value.parameters, `${path}/parameters`);
                for (const { operation, segments } of operationEntries(value)) {
                    push("operation", operation, pointerTo(path, ...segments));
                }
                break;
            case "operation":
                entries("contentOwner", value.parameters, `${path}/parameters`);
                push("contentOwner", value.requestBody, `${path}/requestBody`);
                entries("contentOwner", value.responses, `${path}/responses`);
                push("callbacks", value.callbacks, `${path}/callbacks`);
                break;
            case "contentOwner":
                entries("media", value.content, `${path}/content`);
                entries("contentOwner", value.headers, `${path}/headers`);
                break;
            case "media":
                entries("encoding", value.encoding, `${path}/encoding`);
                break;
            case "encoding":
                entries("contentOwner", value.headers, `${path}/headers`);
                break;
            default:
                kind;
        }
    }
}
/** Expand Media Type Objects before choosing media, inspecting inputs or pruning components. */
export function resolveMediaTypes(document, report) {
    if (!asRecord(document.components)?.mediaTypes && !String(document.openapi).startsWith("3.2.")) {
        return document;
    }
    const copy = structuredClone(document);
    for (const { kind, value, path } of openApiNodes(copy)) {
        if (kind !== "contentOwner") {
            continue;
        }
        const content = asRecord(value.content);
        if (!content) {
            continue;
        }
        for (const [name, media] of Object.entries(content)) {
            let current = asRecord(media);
            const seen = new Set();
            while (typeof current?.$ref === "string") {
                const ref = current.$ref;
                const target = asRecord(resolvePointer(copy, ref));
                if (!target || seen.has(ref)) {
                    const pointer = pointerTo(path, "content", name, "$ref");
                    const message = `Unresolved or cyclic media type reference ${ref} at ${pointer}.`;
                    if (!report) {
                        throw new Error(message);
                    }
                    report(pointer, ref, message);
                    break;
                }
                seen.add(ref);
                current = target;
            }
            if (current && !current.$ref) {
                content[name] = current;
            }
        }
    }
    return copy;
}
