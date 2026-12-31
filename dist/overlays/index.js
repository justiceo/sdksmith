import { asRecord, unescapePointer } from "../emit.js";
const reusablePrefix = "#/components/actions/";
async function importJsonPath() {
    try {
        const { query } = await import("json-p3");
        return query;
    }
    catch (error) {
        throw new Error(`Applying an overlay needs json-p3 (npm install -D json-p3): ${error.message}`, {
            cause: error,
        });
    }
}
/**
 * Applies an Overlay document (Overlay Specification 1.0 to 1.2) to an OpenAPI document: each action in turn updates,
 * copies or removes what its JSONPath selects. `label` names the overlay in errors and warnings, as its file does.
 * `extends` is not read: the overlay is applied to the document it is given.
 */
export async function applyOverlay(document, overlay, label = "overlay") {
    const root = asRecord(overlay);
    if (!root || typeof root.overlay !== "string" || !/^1\.\d+\.\d+/.test(root.overlay)) {
        throw new Error(`${label}: not an Overlay document: "overlay" must be a 1.x version, such as 1.2.0.`);
    }
    if (!Array.isArray(root.actions) || root.actions.length === 0) {
        throw new Error(`${label}: "actions" must be a list of at least one action.`);
    }
    const query = await importJsonPath();
    const result = copyOf(document);
    const warnings = [];
    root.actions.forEach((entry, index) => {
        const path = `${label}#/actions/${index}`;
        const fail = (message, cause) => {
            throw new Error(`${path}: ${message}`, cause === undefined ? undefined : { cause });
        };
        const noEffect = applyAction(result, actionFields(root, entry, fail), query, fail);
        if (noEffect !== undefined) {
            warnings.push({ level: "warning", code: "overlay.noEffect", path, message: noEffect });
        }
    });
    return { document: result, warnings };
}
/** The fields of an action, with those of the reusable action it refers to under them. */
function actionFields(root, entry, fail) {
    const action = asRecord(entry) ?? fail("an action must be an object.");
    if (action.$ref === undefined) {
        return action;
    }
    const { $ref, ...own } = action;
    const name = typeof $ref === "string" && $ref.startsWith(reusablePrefix)
        ? unescapePointer($ref.slice(reusablePrefix.length))
        : undefined;
    const reusable = name === undefined ? undefined : asRecord(asRecord(asRecord(root.components)?.actions)?.[name]);
    if (!reusable) {
        return fail(`$ref must name an action under ${reusablePrefix}, and ${JSON.stringify($ref)} does not.`);
    }
    const fields = asRecord(reusable.fields) ?? {};
    if (fields.target !== undefined) {
        return fail(`the reusable action ${JSON.stringify(name)} has a target, which only its references may have.`);
    }
    return { ...fields, ...own };
}
/** Applies one action, and returns why it changed nothing when it did not. */
function applyAction(document, action, query, fail) {
    const { target, copy } = action;
    if (typeof target !== "string") {
        return fail('an action needs a "target": a JSONPath.');
    }
    const select = (path, field) => {
        try {
            return query(path, document);
        }
        catch (error) {
            return fail(`${field} ${path} is not a JSONPath of RFC 9535: ${error.message}`, error);
        }
    };
    const nodes = select(target, "target");
    if (action.remove !== undefined && typeof action.remove !== "boolean") {
        return fail('"remove" must be true or false.');
    }
    if (copy !== undefined && typeof copy !== "string") {
        return fail('"copy" must be a JSONPath.');
    }
    const hasUpdate = Object.hasOwn(action, "update");
    // The specification gives each of the two way to the other, so with both neither applies.
    if (action.remove !== true && hasUpdate === (copy !== undefined)) {
        return hasUpdate
            ? "The action has both update and copy, so it does neither."
            : "The action has no update, copy or remove.";
    }
    if (nodes.length === 0) {
        return `The target selects nothing: ${target}`;
    }
    if (action.remove === true) {
        removeNodes(document, nodes, fail);
        return undefined;
    }
    const value = copy === undefined ? action.update : copied(select(copy, "copy"), copy, fail);
    updateNodes(document, nodes, value, hasUpdate ? "update" : "what copy selects", fail);
    return undefined;
}
/** What the one node that copy selects holds now: the targets may hold it too, and they are about to change. */
function copied(sources, copy, fail) {
    if (sources.length !== 1) {
        return fail(`copy must select one node, and ${copy} selects ${sources.length}.`);
    }
    return copyOf(sources[0].value);
}
/** Merges the value into each node, appends it, or puts it in the node's place, as the kind of the nodes asks. */
function updateNodes(document, nodes, value, source, fail) {
    const kinds = new Set(nodes.map((node) => kindOf(node.value)));
    if (kinds.size > 1) {
        fail(`the target selects ${[...kinds].join(" and ")} nodes; it must select nodes of one kind.`);
    }
    const [kind] = kinds;
    if (kind !== "array" && kindOf(value) !== kind) {
        const wanted = kind === "object" ? "an object" : "a primitive value";
        fail(`the target selects ${kind} nodes, so ${source} must be ${wanted}.`);
    }
    for (const node of nodes) {
        // Each node gets a copy of its own, so that a later action on one does not change the others.
        const own = copyOf(value);
        if (Array.isArray(node.value)) {
            node.value.push(...(Array.isArray(own) ? own : [own]));
        }
        else if (kind === "object") {
            merge(node.value, own, fail);
        }
        else {
            const [parent, key] = containerOf(document, node, fail);
            parent[key] = own;
        }
    }
}
/**
 * A copy that shares nothing, with the document or within itself. A YAML anchor used twice is one value in memory,
 * and an action on each place it is used would change it twice.
 */
function copyOf(value) {
    return value === undefined ? value : JSON.parse(JSON.stringify(value));
}
function kindOf(value) {
    return Array.isArray(value) ? "array" : typeof value === "object" && value !== null ? "object" : "primitive";
}
/** The object or array a node is in, and its key there. */
function containerOf(document, { location }, fail) {
    if (location.length === 0) {
        return fail("the target is the document itself, which can be updated but not replaced or removed.");
    }
    let parent = document;
    for (const key of location.slice(0, -1)) {
        parent = parent[key];
    }
    return [parent, location.at(-1)];
}
function removeNodes(document, nodes, fail) {
    // Every container is found before anything is removed: removing an item moves those after it in its array.
    const found = nodes.map((node) => containerOf(document, node, fail));
    const indexes = new Map();
    for (const [parent, key] of found) {
        if (Array.isArray(parent)) {
            indexes.set(parent, (indexes.get(parent) ?? new Set()).add(key));
        }
        else {
            delete parent[key];
        }
    }
    for (const [array, removed] of indexes) {
        for (const index of [...removed].sort((left, right) => right - left)) {
            array.splice(index, 1);
        }
    }
}
function merge(target, source, fail) {
    for (const [key, value] of Object.entries(source)) {
        // Assigning it would set the prototype instead of a property.
        if (key === "__proto__") {
            fail("a key can't be named __proto__.");
        }
        const current = target[key];
        if (!Object.hasOwn(target, key)) {
            target[key] = value;
        }
        else if (kindOf(current) !== kindOf(value)) {
            fail(`${JSON.stringify(key)} is ${kindOf(current)} in the document and ${kindOf(value)} in the overlay.`);
        }
        else if (Array.isArray(current)) {
            current.push(...value);
        }
        else if (kindOf(current) === "object") {
            merge(current, value, fail);
        }
        else {
            target[key] = value;
        }
    }
}
