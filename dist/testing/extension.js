import { asRecord, isFiniteNumber } from "../emit.js";
import { generators } from "./runtime-values.js";
function isText(value) {
    return typeof value === "string";
}
function isFlag(value) {
    return typeof value === "boolean";
}
function isTextList(value) {
    return Array.isArray(value) && value.every(isText);
}
function isShape(shape, required = []) {
    return (value) => {
        const object = asRecord(value);
        return (object !== undefined &&
            required.every((key) => object[key] !== undefined) &&
            Object.entries(object).every(([key, item]) => shape[key]?.(item) === true));
    };
}
const checks = {
    status: isFiniteNumber,
    tags: isTextList,
    skip: isFlag,
    skipReason: isText,
    phase: (value) => value === "setup" || value === "main" || value === "teardown",
    dependsOn: isTextList,
    beforeSend: isText,
    postTest: isText,
    security: isText,
    generate: (value) => Object.values(asRecord(value) ?? { value }).every((name) => Object.hasOwn(generators, String(name))),
    captureFromLogs: isShape({ pattern: isPattern, into: isText, group: isFiniteNumber }, ["pattern", "into"]),
    negative: isShape({ enabled: isFlag, fields: isTextList, status: isFiniteNumber, seedExample: isText }),
};
function isPattern(value) {
    if (typeof value !== "string") {
        return false;
    }
    try {
        new RegExp(value);
    }
    catch {
        return false;
    }
    return true;
}
/** Reads the extension of an object. A mistake in it must not change what is sent, so it comes back as `problem`. */
export function readExtension(owner) {
    const extension = asRecord(asRecord(owner)?.["x-spectest"]) ?? {};
    const invalid = Object.keys(extension).find((key) => !Object.hasOwn(checks, key) || !checks[key](extension[key]));
    return invalid === undefined
        ? extension
        : { problem: `x-spectest.${invalid} is not a known field with a valid value` };
}
