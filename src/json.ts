import { asRecord, escapePointer, unescapePointer } from "./emit.js";

/** Structural equality of JSON values; the order of an object's keys does not count. */
export function jsonEqual(left: unknown, right: unknown): boolean {
  if (left === right) {
    return true;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((item, index) => jsonEqual(item, right[index]))
    );
  }
  const leftObject = asRecord(left);
  const rightObject = asRecord(right);
  if (!leftObject || !rightObject) {
    return false;
  }
  const leftKeys = Object.keys(leftObject);
  return (
    leftKeys.length === Object.keys(rightObject).length &&
    leftKeys.every((key) => Object.hasOwn(rightObject, key) && jsonEqual(leftObject[key], rightObject[key]))
  );
}

/** Extends a JSON pointer by path segments, escaping each. */
export function pointerTo(base: string, ...segments: (string | number)[]): string {
  return segments.reduce<string>((path, segment) => `${path}/${escapePointer(String(segment))}`, base);
}

/** The value a local JSON pointer ("#/components/schemas/Pet") names in a document, if there is one. */
export function resolvePointer(document: unknown, ref: string): unknown {
  if (ref === "#") {
    return document;
  }
  if (!ref.startsWith("#/")) {
    return undefined;
  }
  let value: unknown = document;
  for (const segment of ref.slice(2).split("/")) {
    const key = unescapePointer(segment);
    if (Array.isArray(value)) {
      value = /^\d+$/.test(key) ? value[Number(key)] : undefined;
    } else {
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
export function sourceOf(sources: ReadonlyMap<string, string>, path: string): string | undefined {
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

/** Each path of a document with its path item. A `$ref` there is refused, as the converter does: skipping it would hide its operations. */
export function listPathItems(document: Record<string, unknown>): [string, Record<string, unknown>][] {
  return Object.entries(asRecord(document.paths) ?? {}).flatMap(([path, value]) => {
    const pathItem = asRecord(value);
    if (pathItem?.$ref !== undefined) {
      throw new Error(`Path item $ref is not supported: ${pointerTo("#/paths", path)}`);
    }
    return pathItem ? [[path, pathItem]] : [];
  });
}
