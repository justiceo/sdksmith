import { access, readFile } from "node:fs/promises";
import { dirname, extname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { checkConfig } from "./config.js";
class ConfigError extends Error {
    constructor(message, options) {
        super(message, options);
        this.name = "ConfigError";
    }
}
const configFileNames = [
    "sdksmith.config.ts",
    "sdksmith.config.mts",
    "sdksmith.config.js",
    "sdksmith.config.mjs",
    "sdksmith.config.json",
];
async function exists(path) {
    try {
        await access(path);
        return true;
    }
    catch {
        return false;
    }
}
/** Loads the config file named, or else the `sdksmith.config.*` in `directory`; undefined when there is none. */
export async function loadConfigFile(explicit, directory) {
    let path = explicit === undefined ? undefined : resolve(directory, explicit);
    if (path !== undefined && !(await exists(path))) {
        throw new ConfigError(`Config file not found: ${explicit}`);
    }
    for (const name of path === undefined ? configFileNames : []) {
        if (await exists(join(directory, name))) {
            path = join(directory, name);
            break;
        }
    }
    if (path === undefined) {
        return undefined;
    }
    const exported = extname(path) === ".json" ? await readJson(path) : await importDefault(path);
    let config;
    try {
        config = checkConfig(exported, path);
    }
    catch (error) {
        throw new ConfigError(error.message, { cause: error });
    }
    return { config, path, directory: dirname(path) };
}
/** A path in the config file is relative to that file; it is shown (in lint output, say) relative to where sdksmith runs. */
export function configPath(directory, path) {
    return path === undefined ? undefined : relative(process.cwd(), resolve(directory, path)) || ".";
}
async function readJson(path) {
    const contents = await readFile(path, "utf8");
    try {
        return JSON.parse(contents);
    }
    catch (error) {
        throw new ConfigError(`Failed to parse ${path}: ${error.message}`, { cause: error });
    }
}
async function importDefault(path) {
    let loaded;
    try {
        loaded = (await import(pathToFileURL(path).href));
    }
    catch (error) {
        // Node before 22.18 cannot import TypeScript; nothing here can make it, so say what can.
        if (error.code === "ERR_UNKNOWN_FILE_EXTENSION") {
            throw new ConfigError(`Cannot load ${path}: this runtime does not import TypeScript. Run sdksmith with bun or Node 22.18+, or write the config as sdksmith.config.mjs or sdksmith.config.json.`, { cause: error });
        }
        throw new ConfigError(`Failed to load ${path}: ${error.message}`, { cause: error });
    }
    if (loaded.default === undefined) {
        throw new ConfigError(`${path} must have a default export.`);
    }
    return loaded.default;
}
