import net from "node:net";
import tls from "node:tls";
import { asRecord } from "../../emit.js";
import { parsedJson } from "./database.js";
/** Marks a database as taken by a run, from before it holds anything else. */
const claimKey = "sdksmith:claim";
const valueTypes = ["string", "hash", "list", "set", "zset", "stream"];
/** Redis has 16 numbered databases, unless it is set up otherwise. A run takes one that is empty. */
export async function openRedis(url) {
    const connection = await connect(url);
    const index = await claimDatabase(connection, url).catch((error) => {
        connection.close();
        throw error;
    });
    const own = new URL(url);
    own.pathname = `/${index}`;
    const { send } = connection;
    return {
        url: own.href,
        // biome-ignore lint/style/useNamingConvention: environment variables are upper case
        variables: { REDIS_URL: own.href },
        load: (insertAll) => insertAll((table, row) => writeKey(send, table.name, row)),
        read: async () => {
            const rows = Object.fromEntries(valueTypes.map((type) => [type, []]));
            for (const key of await allKeys(send)) {
                const type = String(await send("TYPE", key));
                const value = await readValue(send, type, key);
                const expiry = await expiryOf(send, key);
                // It may have expired since it was listed.
                if (expiry !== -2) {
                    const expires = expiry >= 0 && { expires: new Date(expiry).toISOString() };
                    rows[type].push({ key, value, ...expires });
                }
            }
            return valueTypes.map((name) => {
                return { name, key: ["key"], integers: [], numbered: [], references: {}, rows: rows[name] };
            });
        },
        remove: async () => {
            try {
                await send("FLUSHDB");
            }
            finally {
                connection.close();
            }
        },
    };
}
async function claimDatabase({ send }, url) {
    // The first one is what programs use when they are not told. It is left alone, and so is the one that the URL names.
    const named = Number(new URL(url).pathname.slice(1));
    const indexes = Array.from({ length: 15 }, (_item, index) => index + 1).filter((index) => index !== named);
    for (const index of indexes) {
        try {
            await send("SELECT", String(index));
        }
        catch (error) {
            if (index === indexes[0]) {
                throw error;
            }
            break;
        }
        if ((await send("DBSIZE")) === 0 && (await send("SET", claimKey, "1", "NX")) === "OK") {
            return index;
        }
    }
    throw new Error(`Redis at ${new URL(url).host} has no empty database. FLUSHDB one of 1 to 15 that is not needed.`);
}
/** When a key expires; -1 for never and -2 when it is gone. */
async function expiryOf(send, key) {
    try {
        return Number(await send("PEXPIRETIME", key));
    }
    catch {
        // Before Redis 7 only the remaining time is known, which gives a slightly different result each time.
        const remaining = Number(await send("PTTL", key));
        return remaining < 0 ? remaining : Date.now() + remaining;
    }
}
async function allKeys(send) {
    const keys = new Set();
    let cursor = "0";
    do {
        const [next, page] = (await send("SCAN", cursor, "COUNT", "1000"));
        cursor = next;
        for (const key of page) {
            keys.add(key);
        }
    } while (cursor !== "0");
    keys.delete(claimKey);
    return [...keys].sort();
}
async function readValue(send, type, key) {
    switch (type) {
        case "none":
            return undefined;
        case "string":
            return parsedJson(await send("GET", key));
        case "hash":
            return pairs((await send("HGETALL", key)));
        case "list":
            return (await send("LRANGE", key, "0", "-1")).map(parsedJson);
        case "set":
            return new Set((await send("SMEMBERS", key)));
        case "zset": {
            const scores = pairs((await send("ZRANGE", key, "0", "-1", "WITHSCORES")));
            return Object.fromEntries(Object.entries(scores).map(([member, score]) => [member, scoreOf(String(score))]));
        }
        case "stream":
            // Without their IDs, which are times.
            return (await send("XRANGE", key, "-", "+")).map(([, fields]) => pairs(fields));
        default:
            throw new Error(`Key "${key}" has the type ${type}, which cannot be read.`);
    }
}
/** Redis spells infinite scores "inf" and "-inf", which stay text. */
function scoreOf(text) {
    const score = Number(text);
    return Number.isNaN(score) ? text : score;
}
function pairs(items) {
    return Object.fromEntries(items.flatMap((item, index) => (index % 2 === 0 ? [[item, parsedJson(items[index + 1])]] : [])));
}
async function writeKey(send, type, { key, value, expires, ...others }) {
    const name = String(key);
    const isList = type === "list" || type === "set" || type === "stream";
    const isMap = type === "hash" || type === "zset";
    if (key === undefined || value === undefined || value === null || Object.keys(others).length > 0) {
        throw new Error("a row has a key, a value and optionally expires");
    }
    if ((isList && !Array.isArray(value)) || (isMap && !asRecord(value))) {
        throw new Error(`the value of a ${type} is ${isList ? "a list" : "an object"}`);
    }
    const fields = (item) => Object.entries(asRecord(item) ?? {}).flatMap(([field, content]) => [field, text(content)]);
    switch (type) {
        case "hash":
            await send("HSET", name, ...fields(value));
            break;
        case "zset":
            await send("ZADD", name, ...Object.entries(value).flatMap(([member, score]) => [text(score), member]));
            break;
        case "list":
            await send("RPUSH", name, ...value.map(text));
            break;
        case "set":
            await send("SADD", name, ...value.map(text));
            break;
        case "stream":
            for (const item of value) {
                await send("XADD", name, "*", ...fields(item));
            }
            break;
        default:
            await send("SET", name, text(value));
    }
    if (expires !== undefined && expires !== null) {
        const time = typeof expires === "number" ? expires : Date.parse(String(expires));
        if (Number.isNaN(time)) {
            throw new Error(`expires must be a time, such as <now+1h>, not ${String(expires)}`);
        }
        await send("PEXPIREAT", name, String(time));
    }
}
function text(value) {
    return typeof value === "string" ? value : JSON.stringify(value);
}
/** A client for the few commands above, which a dependency would be too much for. */
async function connect(url) {
    const { protocol, hostname, port, username, password } = new URL(url);
    const address = { host: hostname.replace(/^\[|\]$/g, ""), port: Number(port || 6379) };
    const socket = protocol === "rediss:" ? tls.connect({ ...address, servername: address.host }) : net.connect(address);
    const waiting = [];
    let received = Buffer.alloc(0);
    let failure;
    const fail = (error) => {
        failure ??= new Error(`Redis at ${address.host}:${address.port}: ${error.message}`, { cause: error });
        for (const { reject } of waiting.splice(0)) {
            reject(failure);
        }
    };
    socket.on("error", fail).on("close", () => fail(new Error("the connection was closed")));
    socket.on("data", (chunk) => {
        received = Buffer.concat([received, chunk]);
        let parsed = parseReply(received, 0);
        while (parsed) {
            received = received.subarray(parsed.end);
            const { resolve, reject } = waiting.shift();
            if (parsed.reply instanceof Error) {
                reject(parsed.reply);
            }
            else {
                resolve(parsed.reply);
            }
            parsed = parseReply(received, 0);
        }
    });
    const send = (...command) => new Promise((resolve, reject) => {
        if (failure) {
            reject(failure);
            return;
        }
        waiting.push({ resolve, reject });
        const words = command.map((word) => `$${Buffer.byteLength(word)}\r\n${word}\r\n`);
        socket.write(`*${command.length}\r\n${words.join("")}`);
    });
    const close = () => void socket.destroy();
    try {
        if (password) {
            await send("AUTH", ...(username ? [decodeURIComponent(username)] : []), decodeURIComponent(password));
        }
        else {
            await send("PING");
        }
    }
    catch (error) {
        close();
        throw error;
    }
    return { send, close };
}
/** Reads one reply of the RESP2 protocol, or returns undefined when it has not arrived in full. */
function parseReply(data, start) {
    const lineEnd = data.indexOf("\r\n", start);
    if (lineEnd < 0) {
        return undefined;
    }
    const line = data.toString("utf8", start + 1, lineEnd);
    const next = lineEnd + 2;
    switch (String.fromCharCode(data[start])) {
        case "+":
            return { reply: line, end: next };
        case "-":
            return { reply: new Error(line), end: next };
        case ":":
            return { reply: Number(line), end: next };
        case "$": {
            const end = next + Number(line);
            if (line === "-1") {
                return { reply: null, end: next };
            }
            return data.length < end + 2 ? undefined : { reply: data.toString("utf8", next, end), end: end + 2 };
        }
        case "*": {
            const items = [];
            let end = next;
            for (let index = 0; index < Number(line); index++) {
                const item = parseReply(data, end);
                if (!item) {
                    return undefined;
                }
                if (item.reply instanceof Error) {
                    return item;
                }
                items.push(item.reply);
                ({ end } = item);
            }
            return { reply: items, end };
        }
        default:
            return { reply: new Error(`unexpected reply "${line}"`), end: next };
    }
}
