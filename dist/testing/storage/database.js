import { randomBytes } from "node:crypto";
export function temporaryName(storage) {
    const readable = storage.toLowerCase().replace(/\W/g, "_").slice(0, 30);
    return `sdksmith_${readable}_${randomBytes(4).toString("hex")}`;
}
/** Puts another database into a URL that may name one, or several hosts. */
export function withDatabase(url, database) {
    const [, server, , query = ""] = /^([a-z][\w+]*:\/\/[^/?]*)(\/[^?]*)?(\?.*)?$/i.exec(url) ?? [];
    if (server === undefined) {
        // Without the URL, which may hold a password.
        throw new Error("url is not the URL of a database server, such as postgres://localhost:5432.");
    }
    return `${server}/${database}${query}`;
}
/** A number when that loses nothing, else the text. */
export function exactNumber(text) {
    return String(Number(text)) === text ? Number(text) : text;
}
export function binaryText(data) {
    return `\\x${Buffer.from(data).toString("hex")}`;
}
export function binaryOf(text) {
    return /^\\x(?:[\da-f]{2})*$/i.test(text) ? Buffer.from(text.slice(2), "hex") : undefined;
}
/** Parses text that holds a JSON object or array, for databases that have no type for them. */
export function parsedJson(value) {
    if (typeof value !== "string" || !/^\s*[[{]/.test(value)) {
        return value;
    }
    try {
        return JSON.parse(value);
    }
    catch {
        // It only looks like JSON.
        return value;
    }
}
/** Loads an optional peer dependency, or says how to install it. */
export async function importDriver(name, type, load) {
    try {
        return await load();
    }
    catch (error) {
        throw new Error(`A ${type} storage needs ${name} (npm install -D ${name}): ${error.message}`, {
            cause: error,
        });
    }
}
