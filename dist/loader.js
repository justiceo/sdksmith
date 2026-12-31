import { readdir, readFile, stat } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import YAML from "yaml";
import { asRecord } from "./emit.js";
import { joinOpenApiDocuments } from "./join.js";
import { sourceOf } from "./json.js";
import { applyOverlay } from "./overlays/index.js";
const documentExtensions = new Set([".yaml", ".yml", ".json"]);
export async function loadOpenApiDocument(path, options = {}) {
    return (await loadOpenApiSource(path, options)).document;
}
/**
 * Reads a document from one file, or from every OpenAPI file directly inside a directory, joined, and applies the
 * overlays to it.
 */
export async function loadOpenApiSource(path, options = {}) {
    const source = await readSource(path, options);
    for (const file of options.overlays ?? []) {
        const applied = await applyOverlay(source.document, await readDocumentFile(file), file);
        source.document = applied.document;
        source.warnings.push(...applied.warnings);
    }
    return source;
}
async function readSource(path, options) {
    if (!(await stat(path)).isDirectory()) {
        const document = await readDocumentFile(path);
        return { document, fileOf: () => path, warnings: [] };
    }
    const excluded = new Set((options.exclude ?? []).map((file) => resolve(file)));
    const names = (await readdir(path, { withFileTypes: true }))
        .filter((entry) => !entry.isDirectory() && documentExtensions.has(extname(entry.name).toLowerCase()))
        .map((entry) => entry.name)
        .filter((name) => !excluded.has(resolve(path, name)))
        .sort(compareFileNames);
    if (names.length === 0) {
        throw new Error(`No OpenAPI files (.yaml, .yml, .json) in ${path}`);
    }
    const files = await Promise.all(names.map(async (name) => ({ file: join(path, name), document: await readDocumentFile(join(path, name)) })));
    // An overlay kept beside the files it changes is not one of them.
    const parts = files.filter(({ document }) => asRecord(document)?.overlay === undefined);
    const joined = joinOpenApiDocuments(parts);
    return { document: joined.document, fileOf: (pointer) => sourceOf(joined.sources, pointer), warnings: [] };
}
/** Parses a document that did not come from a named file (standard input): JSON, else YAML. */
export function parseOpenApiText(contents, label) {
    try {
        return contents.trimStart().startsWith("{") ? JSON.parse(contents) : YAML.parse(contents);
    }
    catch (error) {
        throw new Error(`Failed to parse ${label}: ${error.message}`, { cause: error });
    }
}
async function readDocumentFile(path) {
    const contents = await readFile(path, "utf8");
    try {
        return extname(path).toLowerCase() === ".json" ? JSON.parse(contents) : YAML.parse(contents);
    }
    catch (error) {
        throw new Error(`Failed to parse ${path}: ${error.message}`, { cause: error });
    }
}
// Files that start with "_" (the shared definitions) come first, so the bundle opens with them; then by name, compared
// by code unit so that the order is the same on every machine.
function compareFileNames(left, right) {
    const leftShared = left.startsWith("_");
    if (leftShared !== right.startsWith("_")) {
        return leftShared ? -1 : 1;
    }
    return left < right ? -1 : left > right ? 1 : 0;
}
