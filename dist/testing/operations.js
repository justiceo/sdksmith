import { isSupportedOpenApiVersion, operationEntries, resolveOptions, } from "../core.js";
import { asRecord } from "../emit.js";
import { filterDocument, hasOperationFilter, keepOperation, publicDocument, withChildTags } from "../filter.js";
import { listPathItems, pointerTo, resolvePointer } from "../json.js";
import { hoistReferences } from "../references.js";
/** Reads a document the way the generator does, and lists the operations a run may use. */
export function readApiDocument(input, selection, diagnostics) {
    const document = asRecord(input);
    if (!document || !isSupportedOpenApiVersion(document.openapi)) {
        throw new Error("The input is not an OpenAPI 3.0, 3.1 or 3.2 document.");
    }
    const options = resolveOptions(selection);
    const visible = hoistReferences(options.includeInternal ? document : publicDocument(document), diagnostics);
    // What a selected operation may depend on: everything that is not ruled out.
    const eligible = resolveOptions({ excludeTags: options.excludeTags });
    const root = filterDocument(visible, eligible, diagnostics);
    const wanted = withChildTags(root, options);
    const operations = [];
    for (const [path, pathItem] of listPathItems(root)) {
        for (const { method, operation, segments } of operationEntries(pathItem)) {
            if (operation.deprecated === true && !options.includeDeprecated) {
                continue;
            }
            operations.push({
                id: isText(operation.operationId) ? operation.operationId : slug(`${method}-${path}`) || "openapi-operation",
                method: segments.length === 1 ? method.toUpperCase() : method,
                path,
                pointer: pointerTo("#/paths", path, ...segments),
                operation,
                tags: Array.isArray(operation.tags) ? operation.tags.map(String) : [],
                selected: keepOperation(root, pathItem, operation, wanted),
                ...resolveParts(root, pathItem, operation),
            });
        }
    }
    for (const id of options.operationIds) {
        if (!operations.some((item) => item.operation.operationId === id)) {
            throw new Error(`No operation has operationId "${id}".`);
        }
    }
    const securitySchemes = asRecord(asRecord(root.components)?.securitySchemes) ?? {};
    return { root, operations, securitySchemes, narrowed: hasOperationFilter({ ...options, excludeTags: [] }) };
}
function resolveParts(root, pathItem, operation) {
    const parameters = [pathItem.parameters, operation.parameters]
        .flatMap((list) => (Array.isArray(list) ? list : []))
        .map((raw) => dereference(root, raw));
    const requestBody = dereference(root, operation.requestBody);
    const responses = Object.entries(asRecord(operation.responses) ?? {}).map(([status, raw]) => [status, dereference(root, raw)]);
    const broken = [...parameters, requestBody, ...responses.map(([, response]) => response)].find(({ problem }) => problem);
    if (broken) {
        return { parameters: [], responses: {}, problem: broken.problem };
    }
    const byPlace = new Map();
    for (const { value } of parameters) {
        if (isText(value?.name) && isText(value.in)) {
            byPlace.set(`${value.in}:${value.name}`, value);
        }
    }
    return {
        parameters: [...byPlace.values()],
        requestBody: requestBody.value,
        responses: Object.fromEntries(responses.map(([status, { value }]) => [status, value ?? {}])),
    };
}
/** Follows a chain of Reference Objects. */
export function dereference(root, value) {
    let current = asRecord(value);
    const seen = new Set();
    while (typeof current?.$ref === "string") {
        const ref = current.$ref;
        if (!ref.startsWith("#")) {
            return { problem: `external or unsupported ref '${ref}'` };
        }
        if (seen.has(ref)) {
            return { problem: `circular ref '${ref}'` };
        }
        seen.add(ref);
        const target = asRecord(resolvePointer(root, ref));
        if (!target) {
            return { problem: `unresolved ref '${ref}'` };
        }
        const { $ref: _ref, ...siblings } = current;
        current = { ...target, ...siblings };
    }
    return { value: current };
}
/** The operation a request reaches: of several templates that match, the one with the most literal segments. */
export function matchOperation(operations, method, pathname, prefixOf) {
    const literals = (path) => path.split("/").filter((segment) => !segment.includes("{")).length;
    return operations
        .filter((item) => item.method === method && templatePattern(prefixOf(item) + item.path).test(pathname))
        .sort((left, right) => literals(right.path) - literals(left.path))[0];
}
function templatePattern(template) {
    const parts = template.split(/\{[^}]+\}/).map((literal) => literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    return new RegExp(`^${parts.join("[^/]+")}$`);
}
export function slug(text) {
    return text
        .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
        .replace(/[^a-zA-Z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .toLowerCase();
}
function isText(value) {
    return typeof value === "string" && value.length > 0;
}
