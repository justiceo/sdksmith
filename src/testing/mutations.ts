import { asRecord, isFiniteNumber } from "../emit.js";
import { hasPlaceholder } from "./runtime-values.js";
import type { SchemaValidator } from "./schema.js";

type ObjectMap = Record<string, unknown>;

/** An invalid variant of a valid value. */
export interface Mutation {
  /** Names the field and the constraint it breaks, for the case's ID. */
  key: string;
  value: unknown;
}

const invalidFormats: Record<string, string> = {
  email: "not-an-email",
  date: "not-a-date",
  "date-time": "not-a-date-time",
  uri: "::not a uri::",
  uuid: "not-a-uuid",
  ipv4: "999.999.999.999",
  ipv6: "not-an-ipv6",
};

/** Breaks one constraint of one top-level property at a time. */
export function mutateBody(
  schema: unknown,
  seed: ObjectMap,
  validator: SchemaValidator,
  fields?: string[],
): Mutation[] {
  const object = validator.resolve(schema);
  const properties = asRecord(object?.properties);
  if (!object || !properties) {
    return [];
  }
  const required = Array.isArray(object.required) ? object.required : [];
  const mutations: Mutation[] = [];
  for (const [name, property] of Object.entries(properties)) {
    // A generated value may be there to satisfy more than its schema, such as being new.
    if ((fields && !fields.includes(name)) || hasPlaceholder(seed[name])) {
      continue;
    }
    if (required.includes(name)) {
      const { [name]: _removed, ...rest } = seed;
      mutations.push({ key: `${fieldSlug(name)}-required`, value: rest });
    }
    for (const { key, value } of mutateValue(name, validator.resolve(property), seed[name])) {
      mutations.push({ key, value: { ...seed, [name]: value } });
    }
  }
  if (object.additionalProperties === false && !fields) {
    mutations.push({ key: "additional-properties", value: { ...seed, __spectestUnexpectedProperty: "unexpected" } });
  }
  return mutations.filter(({ value }) => validator.issues(schema, value).length > 0);
}

/** Like `mutateBody`, for a query or cookie parameter, whose value reaches the server as text. */
export function mutateParameter(name: string, schema: unknown, seed: unknown, validator: SchemaValidator): Mutation[] {
  const resolved = validator.resolve(schema);
  if (hasPlaceholder(seed)) {
    return [];
  }
  return mutateValue(name, resolved, seed).filter(({ key, value }) => {
    const isText = typeof value === "string";
    // The number 5 for a string, or an object for an array, is valid text once it is in a URL.
    return (isText || !key.endsWith("-type")) && validator.issues(schema, value).length > 0;
  });
}

function mutateValue(name: string, schema: ObjectMap | undefined, seed: unknown): Mutation[] {
  if (!schema) {
    return [];
  }
  const mutations: Mutation[] = [];
  const add = (constraint: string, value: unknown): void => {
    mutations.push({ key: `${fieldSlug(name)}-${constraint}`, value });
  };
  const types = [schema.type].flat().filter((type) => typeof type === "string" && type !== "null");
  const { minLength, maxLength, minimum, maximum, minItems, maxItems, format } = schema;
  if (types.includes("string") || typeof seed === "string") {
    if (isFiniteNumber(minLength) && minLength > 0) {
      add("min-length", "x".repeat(minLength - 1));
    }
    if (isFiniteNumber(maxLength)) {
      add("max-length", "x".repeat(maxLength + 1));
    }
  }
  if (types.includes("number") || types.includes("integer") || typeof seed === "number") {
    if (isFiniteNumber(minimum)) {
      add("minimum", minimum - 1);
    }
    if (isFiniteNumber(maximum)) {
      add("maximum", maximum + 1);
    }
  }
  if (Array.isArray(schema.enum)) {
    add("enum", "__not-a-valid-enum-member__");
  }
  if (typeof schema.pattern === "string") {
    add("pattern", "__pattern-violation__");
  }
  if (typeof format === "string" && invalidFormats[format] !== undefined) {
    add("format", invalidFormats[format]);
  }
  const [type] = types;
  if (type !== undefined) {
    add("type", type === "string" ? 12345 : type === "array" ? { not: "an-array" } : "not-the-right-type");
  }
  if (Array.isArray(seed)) {
    if (isFiniteNumber(minItems) && minItems > 0) {
      add("min-items", seed.slice(0, minItems - 1));
    }
    if (isFiniteNumber(maxItems)) {
      add("max-items", new Array(maxItems + 1).fill(seed[0] ?? {}));
    }
  }
  return mutations;
}

function fieldSlug(name: string): string {
  return name
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
}
