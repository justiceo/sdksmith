import { readdir, readFile, stat } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import YAML from "yaml";
import { joinOpenApiDocuments } from "./join.js";
import { sourceOf } from "./json.js";
const documentExtensions = new Set([".yaml", ".yml", ".json"]);
export async function loadOpenApiDocument(path, options = {}) {
    return (await loadOpenApiSource(path, options)).document;
}
/** Reads a document from one file, or from every OpenAPI file directly inside a directory, joined. */
export async function loadOpenApiSource(path, options = {}) {
    if (!(await stat(path)).isDirectory()) {
        const document = await readDocumentFile(path);
        return { document, fileOf: () => path };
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
    const parts = await Promise.all(names.map(async (name) => ({ file: join(path, name), document: await readDocumentFile(join(path, name)) })));
    const joined = joinOpenApiDocuments(parts);
    return { document: joined.document, fileOf: (pointer) => sourceOf(joined.sources, pointer) };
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
