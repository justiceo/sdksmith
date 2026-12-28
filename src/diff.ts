import { type HttpMethod, operationEntries } from "./core.js";
import { asRecord } from "./emit.js";
import { resolveMediaTypes, jsonEqual, listPathItems, pointerTo, resolvePointer } from "./json.js";

export interface ApiChange {
  /** breaking: a client written against the old document can stop working. */
  level: "breaking" | "compatible";
  code: string;
  message: string;
  /** JSON pointer into the new document, or to where the thing was when it has been removed. */
  path: string;
}

type Direction = "request" | "response";
type Json = Record<string, unknown>;

interface DiffState {
  before: Json;
  after: Json;
  changes: ApiChange[];
  /** Schema pairs already compared, by direction: a schema used in many places, or inside itself, is compared once. */
  seen: Record<Direction, WeakMap<object, WeakSet<object>>>;
  /** The pairs of schemas isSameSchema is in the middle of comparing: one met again inside itself is taken as the same. */
  probing: { was: object; now: object }[];
  shapes: WeakMap<object, Shape>;
  /** The schema made for a property two `allOf` members both define, kept so that it is the same object each time. */
  folded: WeakMap<object, WeakMap<object, Json>>;
}

interface SchemaSide {
  node: unknown;
  path: string;
}

interface Located extends SchemaSide {
  node: Json;
  /** Written as "this or null" around the schema. */
  nullable: boolean;
}

interface Variants {
  keyword: "oneOf" | "anyOf";
  nodes: { node: unknown; index: number }[];
  discriminator?: Json;
}

/** A schema with its `$ref`s and `allOf` folded in and its spellings of "or null" read. */
interface Shape {
  schema: Json;
  /** undefined: any type. */
  types?: Set<string>;
  nullable: boolean;
  /** The values of `enum` or `const`, without null. */
  values?: unknown[];
  properties: Map<string, unknown>;
  required: Set<string>;
  variants?: Variants;
}

const MAX_DEPTH = 64;
// Compared as documentation, not as part of what a value may be.
const annotationKeys = new Set([
  "description",
  "title",
  "summary",
  "example",
  "examples",
  "deprecated",
  "externalDocs",
  "default",
  "$comment",
]);
// Keywords this comparison does not look inside; a change to one is reported as breaking rather than missed.
const opaqueKeywords = [
  "not",
  "if",
  "then",
  "else",
  "contains",
  "prefixItems",
  "patternProperties",
  "propertyNames",
  "dependentSchemas",
  "dependentRequired",
  "unevaluatedProperties",
  "unevaluatedItems",
  "minContains",
  "maxContains",
];

/**
 * Lists what changed between two versions of an API, each change marked breaking or compatible. Schemas are compared
 * by structure through their `$ref`s, so renaming or inlining a component is not a change.
 */
export function diffOpenApiDocuments(before: unknown, after: unknown): ApiChange[] {
  const beforeDocument = asRecord(before);
  const afterDocument = asRecord(after);
  if (!beforeDocument || !afterDocument) {
    throw new Error("Both documents must be OpenAPI objects.");
  }
  const state: DiffState = {
    before: resolveMediaTypes(beforeDocument),
    after: resolveMediaTypes(afterDocument),
    changes: [],
    seen: { request: new WeakMap(), response: new WeakMap() },
    probing: [],
    shapes: new WeakMap(),
    folded: new WeakMap(),
  };
  compareOperations(state);

  const unique = new Map<string, ApiChange>();
  for (const change of state.changes) {
    unique.set(`${change.code}\n${change.path}\n${change.message}`, change);
  }
  return [...unique.values()].sort(
    (left, right) =>
      compareText(left.level, right.level) || compareText(left.path, right.path) || compareText(left.code, right.code),
  );
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function breaking(state: DiffState, code: string, path: string, message: string): void {
  state.changes.push({ level: "breaking", code, message, path });
}

function compatible(state: DiffState, code: string, path: string, message: string): void {
  state.changes.push({ level: "compatible", code, message, path });
}

// ---- Operations

interface OperationEntry {
  method: HttpMethod;
  path: string;
  pointer: string;
  operation: Json;
  pathItem: Json;
}

// "/pets/{petId}" and "/pets/{id}" are one URL, so operations are matched with the parameter names left out.
function operationKey(method: string, path: string): string {
  return `${method} ${path.replace(/\{[^}]*\}/g, "{}")}`;
}

function listOperations(document: Json): Map<string, OperationEntry> {
  const operations = new Map<string, OperationEntry>();
  for (const [path, pathItem] of listPathItems(document).sort(([left], [right]) => compareText(left, right))) {
    for (const { method, operation, segments } of operationEntries(pathItem)) {
      const pointer = pointerTo("#/paths", path, ...segments);
      operations.set(operationKey(method, path), { method, path, pointer, operation, pathItem });
    }
  }
  return operations;
}

function label(entry: OperationEntry): string {
  const id = entry.operation.operationId;
  return `${entry.method.toUpperCase()} ${entry.path}${typeof id === "string" ? ` (${id})` : ""}`;
}

function compareOperations(state: DiffState): void {
  const beforeOperations = listOperations(state.before);
  const afterOperations = listOperations(state.after);
  for (const [key, before] of beforeOperations) {
    const after = afterOperations.get(key);
    if (!after) {
      breaking(state, "operation.removed", before.pointer, `${label(before)} was removed.`);
      continue;
    }
    compareOperation(state, before, after);
  }
  for (const [key, after] of afterOperations) {
    if (!beforeOperations.has(key)) {
      compatible(state, "operation.added", after.pointer, `${label(after)} was added.`);
    }
  }
}

function compareOperation(state: DiffState, before: OperationEntry, after: OperationEntry): void {
  const name = label(after);
  if (before.operation.operationId !== after.operation.operationId) {
    const message = `${name}: the operationId was ${String(before.operation.operationId)}.`;
    breaking(state, "operation.id.changed", pointerTo(after.pointer, "operationId"), message);
  }
  if (annotationsDiffer(before.operation, after.operation) || !jsonEqual(before.operation.tags, after.operation.tags)) {
    compatible(state, "documentation.changed", after.pointer, `${name}: its documentation changed.`);
  }
  compareParameters(state, before, after);
  compareRequestBody(state, before, after);
  compareResponses(state, before, after);
  compareSecurity(state, before, after);
}

function annotationsDiffer(before: Json, after: Json): boolean {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const key of keys) {
    if (isAnnotationKey(key) && !jsonEqual(before[key], after[key])) {
      return true;
    }
  }
  return false;
}

/** Follows `$ref`s between reusable parameters, bodies, responses and headers, keeping the pointer of what is found. */
function deref(document: Json, value: unknown, path: string): { value: Json; path: string } | undefined {
  let current = asRecord(value);
  let currentPath = path;
  for (let depth = 0; current && typeof current.$ref === "string"; depth += 1) {
    if (depth >= MAX_DEPTH) {
      return undefined;
    }
    currentPath = current.$ref;
    current = asRecord(resolvePointer(document, current.$ref));
  }
  return current ? { value: current, path: currentPath } : undefined;
}

// ---- Parameters

interface ParameterEntry {
  parameter: Json;
  path: string;
  location: string;
  name: string;
}

function listParameters(document: Json, entry: OperationEntry): Map<string, ParameterEntry> {
  const parameters = new Map<string, ParameterEntry>();
  const add = (list: unknown, base: string): void => {
    (Array.isArray(list) ? list : []).forEach((written, index) => {
      const found = deref(document, written, pointerTo(base, "parameters", index));
      const location = found?.value.in;
      const name = found?.value.name;
      if (found && typeof location === "string" && typeof name === "string") {
        // Header names are case-insensitive. An operation's parameter replaces its path's.
        const key = `${location}:${location === "header" ? name.toLowerCase() : name}`;
        parameters.set(key, { parameter: found.value, path: found.path, location, name });
      }
    });
  };
  add(entry.pathItem.parameters, pointerTo("#/paths", entry.path));
  add(entry.operation.parameters, entry.pointer);
  return parameters;
}

function isRequired(parameter: Json): boolean {
  return parameter.in === "path" || parameter.required === true;
}

function parameterSchema(parameter: Json, path: string): SchemaSide {
  if (parameter.schema !== undefined) {
    return { node: parameter.schema, path: pointerTo(path, "schema") };
  }
  const [mediaType, media] = Object.entries(asRecord(parameter.content) ?? {})[0] ?? [];
  return mediaType === undefined
    ? { node: undefined, path: pointerTo(path, "schema") }
    : { node: asRecord(media)?.schema, path: pointerTo(path, "content", mediaType, "schema") };
}

// How a parameter's value is written on the wire, with the defaults OpenAPI gives each location filled in.
function serialization(parameter: Json): string {
  const style = parameter.style ?? (parameter.in === "query" || parameter.in === "cookie" ? "form" : "simple");
  const explode = parameter.explode ?? style === "form";
  return `${String(style)}${explode ? ", exploded" : ""}`;
}

function compareParameters(state: DiffState, before: OperationEntry, after: OperationEntry): void {
  const name = label(after);
  const beforeParameters = listParameters(state.before, before);
  const afterParameters = listParameters(state.after, after);
  for (const [key, was] of beforeParameters) {
    const now = afterParameters.get(key);
    const subject = `${name}: the ${was.location} parameter "${was.name}"`;
    if (!now) {
      const path = pointerTo(after.pointer, "parameters");
      breaking(state, "request.parameter.removed", path, `${subject} is no longer accepted.`);
      continue;
    }
    if (!isRequired(was.parameter) && isRequired(now.parameter)) {
      breaking(state, "request.parameter.required", now.path, `${subject} became required.`);
    } else if (isRequired(was.parameter) && !isRequired(now.parameter)) {
      compatible(state, "request.parameter.optional", now.path, `${subject} became optional.`);
    }
    if (serialization(was.parameter) !== serialization(now.parameter)) {
      const message = `${subject} is serialized as ${serialization(now.parameter)}, and was ${serialization(was.parameter)}.`;
      breaking(state, "request.parameter.serialization.changed", now.path, message);
    }
    compareSchema(state, "request", parameterSchema(was.parameter, was.path), parameterSchema(now.parameter, now.path));
  }
  for (const [key, now] of afterParameters) {
    if (beforeParameters.has(key)) {
      continue;
    }
    const subject = `${name}: the ${now.location} parameter "${now.name}"`;
    if (isRequired(now.parameter)) {
      breaking(state, "request.parameter.added.required", now.path, `${subject} was added and is required.`);
    } else {
      compatible(state, "request.parameter.added", now.path, `${subject} was added.`);
    }
  }
}

// ---- Request body

function mediaTypes(content: unknown): Map<string, { name: string; media: Json }> {
  const result = new Map<string, { name: string; media: Json }>();
  for (const [name, media] of Object.entries(asRecord(content) ?? {})) {
    result.set(name.split(";")[0]!.trim().toLowerCase(), { name, media: asRecord(media) ?? {} });
  }
  return result;
}

function compareContent(
  state: DiffState,
  direction: Direction,
  subject: string,
  before: { value: Json; path: string },
  after: { value: Json; path: string },
): void {
  const beforeTypes = mediaTypes(before.value.content);
  const afterTypes = mediaTypes(after.value.content);
  const afterContent = pointerTo(after.path, "content");
  for (const [key, was] of beforeTypes) {
    const now = afterTypes.get(key);
    if (!now) {
      const message =
        direction === "request" ? `${subject}: ${key} is no longer accepted.` : `${subject}: ${key} is no longer sent.`;
      breaking(state, `${direction}.mediaType.removed`, afterContent, message);
      continue;
    }
    if (was.media.itemSchema !== undefined || now.media.itemSchema !== undefined) {
      compareSchema(
        state,
        direction,
        { node: was.media.itemSchema, path: pointerTo(before.path, "content", was.name, "itemSchema") },
        { node: now.media.itemSchema, path: pointerTo(afterContent, now.name, "itemSchema") },
      );
    }
    compareSchema(
      state,
      direction,
      { node: was.media.schema, path: pointerTo(before.path, "content", was.name, "schema") },
      { node: now.media.schema, path: pointerTo(afterContent, now.name, "schema") },
    );
  }
  for (const [key, now] of afterTypes) {
    if (!beforeTypes.has(key)) {
      const message = `${subject}: ${key} was added.`;
      compatible(state, `${direction}.mediaType.added`, pointerTo(afterContent, now.name), message);
    }
  }
}

function compareRequestBody(state: DiffState, before: OperationEntry, after: OperationEntry): void {
  const name = label(after);
  const was = deref(state.before, before.operation.requestBody, pointerTo(before.pointer, "requestBody"));
  const now = deref(state.after, after.operation.requestBody, pointerTo(after.pointer, "requestBody"));
  if (!was && !now) {
    return;
  }
  if (!was && now) {
    if (now.value.required === true) {
      breaking(state, "request.body.added.required", now.path, `${name}: a required request body was added.`);
    } else {
      compatible(state, "request.body.added", now.path, `${name}: an optional request body was added.`);
    }
    return;
  }
  if (was && !now) {
    breaking(state, "request.body.removed", after.pointer, `${name}: the request body is no longer accepted.`);
    return;
  }
  if (was!.value.required !== true && now!.value.required === true) {
    breaking(state, "request.body.required", now!.path, `${name}: the request body became required.`);
  } else if (was!.value.required === true && now!.value.required !== true) {
    compatible(state, "request.body.optional", now!.path, `${name}: the request body became optional.`);
  }
  compareContent(state, "request", `${name}: request body`, was!, now!);
}

// ---- Responses

function compareResponses(state: DiffState, before: OperationEntry, after: OperationEntry): void {
  const name = label(after);
  const beforeResponses = asRecord(before.operation.responses) ?? {};
  const afterResponses = asRecord(after.operation.responses) ?? {};
  const afterBase = pointerTo(after.pointer, "responses");
  const statuses = (responses: Json): string[] => Object.keys(responses).filter((key) => !key.startsWith("x-"));
  for (const status of statuses(beforeResponses)) {
    if (!Object.hasOwn(afterResponses, status)) {
      breaking(state, "response.status.removed", afterBase, `${name}: the ${status} response was removed.`);
      continue;
    }
    const was = deref(state.before, beforeResponses[status], pointerTo(before.pointer, "responses", status));
    const now = deref(state.after, afterResponses[status], pointerTo(afterBase, status));
    if (!was || !now) {
      continue;
    }
    const subject = `${name}: ${status} response`;
    compareContent(state, "response", subject, was, now);
    compareResponseHeaders(state, subject, was, now);
  }
  for (const status of statuses(afterResponses)) {
    if (!Object.hasOwn(beforeResponses, status)) {
      const message = `${name}: a ${status} response was added.`;
      compatible(state, "response.status.added", pointerTo(afterBase, status), message);
    }
  }
}

function compareResponseHeaders(
  state: DiffState,
  subject: string,
  before: { value: Json; path: string },
  after: { value: Json; path: string },
): void {
  const headers = (document: Json, side: { value: Json; path: string }): Map<string, { value: Json; path: string }> => {
    const result = new Map<string, { value: Json; path: string }>();
    for (const [name, written] of Object.entries(asRecord(side.value.headers) ?? {})) {
      const found = deref(document, written, pointerTo(side.path, "headers", name));
      if (found) {
        result.set(name.toLowerCase(), found);
      }
    }
    return result;
  };
  const beforeHeaders = headers(state.before, before);
  const afterHeaders = headers(state.after, after);
  for (const [name, was] of beforeHeaders) {
    const now = afterHeaders.get(name);
    if (!now) {
      const message = `${subject}: the header "${name}" is no longer sent.`;
      breaking(state, "response.header.removed", pointerTo(after.path, "headers"), message);
      continue;
    }
    if (was.value.required === true && now.value.required !== true) {
      breaking(state, "response.header.optional", now.path, `${subject}: the header "${name}" became optional.`);
    }
    compareSchema(state, "response", parameterSchema(was.value, was.path), parameterSchema(now.value, now.path));
  }
  for (const [name, now] of afterHeaders) {
    if (!beforeHeaders.has(name)) {
      compatible(state, "response.header.added", now.path, `${subject}: the header "${name}" was added.`);
    }
  }
}

// ---- Security

type Requirement = Map<string, Set<string>>;

// An operation's alternatives: a caller needs to meet one of them. No requirements at all is one empty alternative.
function requirements(document: Json, operation: Json): Requirement[] {
  const written = Array.isArray(operation.security)
    ? operation.security
    : Array.isArray(document.security)
      ? document.security
      : [];
  const alternatives = written.map((requirement) => {
    const schemes: Requirement = new Map();
    for (const [name, scopes] of Object.entries(asRecord(requirement) ?? {})) {
      schemes.set(name, new Set(Array.isArray(scopes) ? scopes.map(String) : []));
    }
    return schemes;
  });
  return alternatives.length > 0 ? alternatives : [new Map()];
}

/** Whether a caller who meets `held` is sure to meet `wanted`. */
function meets(held: Requirement, wanted: Requirement): boolean {
  for (const [name, scopes] of wanted) {
    const heldScopes = held.get(name);
    if (!heldScopes || [...scopes].some((scope) => !heldScopes.has(scope))) {
      return false;
    }
  }
  return true;
}

function describeRequirement(requirement: Requirement): string {
  if (requirement.size === 0) {
    return "no credentials";
  }
  return [...requirement]
    .map(([name, scopes]) => (scopes.size > 0 ? `${name}[${[...scopes].join(", ")}]` : name))
    .join(" + ");
}

function compareSecurity(state: DiffState, before: OperationEntry, after: OperationEntry): void {
  const name = label(after);
  const was = requirements(state.before, before.operation);
  const now = requirements(state.after, after.operation);
  const path = Array.isArray(after.operation.security) ? pointerTo(after.pointer, "security") : after.pointer;
  for (const alternative of was) {
    if (!now.some((wanted) => meets(alternative, wanted))) {
      const message = `${name}: ${describeRequirement(alternative)} is no longer enough.`;
      breaking(state, "security.tightened", path, message);
    }
  }
  for (const alternative of now) {
    if (!was.some((wanted) => meets(alternative, wanted))) {
      const message = `${name}: ${describeRequirement(alternative)} is now enough.`;
      compatible(state, "security.loosened", path, message);
    }
  }
  const schemes = (document: Json): Json => asRecord(asRecord(document.components)?.securitySchemes) ?? {};
  for (const scheme of new Set(now.flatMap((requirement) => [...requirement.keys()]))) {
    const definition = (document: Json): Json => {
      const { description: _description, ...rest } = asRecord(schemes(document)[scheme]) ?? {};
      return Object.fromEntries(Object.entries(rest).filter(([key]) => !key.startsWith("x-")));
    };
    if (Object.hasOwn(schemes(state.before), scheme) && !jsonEqual(definition(state.before), definition(state.after))) {
      const message = `The security scheme "${scheme}" is defined differently.`;
      breaking(state, "security.scheme.changed", pointerTo("#/components/securitySchemes", scheme), message);
    }
  }
}

// ---- Schemas

const anySchema: Json = {};

function isAnnotationKey(key: string): boolean {
  return annotationKeys.has(key) || (key.startsWith("x-") && key !== "x-validations");
}

function isNullSchema(document: Json, value: unknown): boolean {
  const schema = deref(document, value, "")?.value;
  return (
    schema?.type === "null" || schema?.const === null || (Array.isArray(schema?.enum) && jsonEqual(schema.enum, [null]))
  );
}

/**
 * Finds the schema a position stands for: through `$ref`s that add nothing but documentation, and through a
 * "this or null" wrapper. What is found is the same object wherever it is reached from, with the pointer it has in its
 * own right, so a shared component is compared once and reported at one path.
 */
function locate(document: Json, side: SchemaSide): Located {
  let node = asRecord(side.node) ?? anySchema;
  let path = side.path;
  let nullable = false;
  for (let depth = 0; depth < MAX_DEPTH; depth += 1) {
    const structural = Object.keys(node).filter((key) => !isAnnotationKey(key));
    if (structural.length === 1 && typeof node.$ref === "string") {
      const target = asRecord(resolvePointer(document, node.$ref));
      if (!target) {
        break;
      }
      path = node.$ref;
      node = target;
      continue;
    }
    // OpenAPI 3.0's way to make a referenced schema nullable: allOf with one member, beside `nullable`.
    const single = Array.isArray(node.allOf) && node.allOf.length === 1 ? asRecord(node.allOf[0]) : undefined;
    if (single && structural.every((key) => key === "allOf" || key === "nullable")) {
      nullable ||= node.nullable === true;
      path = pointerTo(path, "allOf", 0);
      node = single;
      continue;
    }
    const keyword = structural.find((key) => key === "oneOf" || key === "anyOf");
    const members = keyword === undefined ? undefined : node[keyword];
    if (keyword !== undefined && structural.length === 1 && Array.isArray(members)) {
      const real = members
        .map((member, index) => ({ member, index }))
        .filter((item) => !isNullSchema(document, item.member));
      if (real.length === 1 && members.length > 1 && asRecord(real[0]!.member)) {
        path = pointerTo(path, keyword, real[0]!.index);
        node = asRecord(real[0]!.member)!;
        nullable = true;
        continue;
      }
    }
    break;
  }
  return { node, path, nullable };
}

function mergeSchemas(state: DiffState, base: Json, extra: Json): Json {
  const merged: Json = { ...base, ...extra };
  if (Array.isArray(base["x-validations"]) && Array.isArray(extra["x-validations"])) {
    merged["x-validations"] = [...base["x-validations"], ...extra["x-validations"]];
  }
  const baseProperties = asRecord(base.properties);
  const extraProperties = asRecord(extra.properties);
  if (baseProperties && extraProperties) {
    const properties: Json = { ...baseProperties };
    for (const [name, schema] of Object.entries(extraProperties)) {
      properties[name] = Object.hasOwn(properties, name) ? foldPair(state, properties[name], schema) : schema;
    }
    merged.properties = properties;
  } else if (baseProperties) {
    merged.properties = baseProperties;
  }
  if (Array.isArray(base.required) && Array.isArray(extra.required)) {
    merged.required = [...new Set([...base.required, ...extra.required])];
  } else if (Array.isArray(base.required)) {
    merged.required = base.required;
  }
  if (base.additionalProperties === false) {
    merged.additionalProperties = false;
  }
  return merged;
}

// A property that two `allOf` members both define must satisfy both definitions.
function foldPair(state: DiffState, left: unknown, right: unknown): unknown {
  const leftObject = asRecord(left);
  const rightObject = asRecord(right);
  if (!leftObject || !rightObject || leftObject === rightObject) {
    return right;
  }
  let byRight = state.folded.get(leftObject);
  if (!byRight) {
    byRight = new WeakMap();
    state.folded.set(leftObject, byRight);
  }
  let folded = byRight.get(rightObject);
  if (!folded) {
    folded = { allOf: [leftObject, rightObject] };
    byRight.set(rightObject, folded);
  }
  return folded;
}

function flatten(state: DiffState, document: Json, value: unknown, open: Set<object>): Json {
  const schema = asRecord(value);
  // A schema reached again inside its own `allOf` adds nothing to itself.
  if (!schema || open.has(schema)) {
    return {};
  }
  open.add(schema);
  let result: Json = {};
  if (typeof schema.$ref === "string") {
    result = mergeSchemas(state, result, flatten(state, document, resolvePointer(document, schema.$ref), open));
  }
  for (const member of Array.isArray(schema.allOf) ? schema.allOf : []) {
    result = mergeSchemas(state, result, flatten(state, document, member, open));
  }
  const { $ref: _ref, allOf: _allOf, ...own } = schema;
  result = mergeSchemas(state, result, own);
  open.delete(schema);
  return result;
}

function shapeOf(state: DiffState, document: Json, node: Json): Shape {
  const known = state.shapes.get(node);
  if (known) {
    return known;
  }
  const schema = flatten(state, document, node, new Set());
  let nullable = schema.nullable === true;
  let types: Set<string> | undefined;
  if (typeof schema.type === "string") {
    types = new Set([schema.type]);
  } else if (Array.isArray(schema.type)) {
    types = new Set(schema.type.filter((type): type is string => typeof type === "string"));
  }
  if (types?.delete("null")) {
    nullable = true;
  }
  let values = schema.const !== undefined ? [schema.const] : Array.isArray(schema.enum) ? schema.enum : undefined;
  if (values?.includes(null)) {
    nullable = true;
    values = values.filter((item) => item !== null);
  }
  let variants: Variants | undefined;
  for (const keyword of ["oneOf", "anyOf"] as const) {
    const members = schema[keyword];
    if (!variants && Array.isArray(members)) {
      const nodes = members
        .map((member, index) => ({ node: member as unknown, index }))
        .filter((item) => !isNullSchema(document, item.node));
      nullable ||= nodes.length < members.length;
      variants = { keyword, nodes, discriminator: asRecord(schema.discriminator) };
    }
  }
  const properties = new Map(Object.entries(asRecord(schema.properties) ?? {}));
  if (!types && !values) {
    if (properties.size > 0) {
      types = new Set(["object"]);
    } else if (schema.items !== undefined) {
      types = new Set(["array"]);
    }
  }
  const required = new Set(Array.isArray(schema.required) ? schema.required.map(String) : []);
  const shape: Shape = { schema, types, nullable, values, properties, required, variants };
  state.shapes.set(node, shape);
  return shape;
}

function compareSchema(state: DiffState, direction: Direction, before: SchemaSide, after: SchemaSide): void {
  const was = locate(state.before, before);
  const now = locate(state.after, after);
  const wasShape = shapeOf(state, state.before, was.node);
  const nowShape = shapeOf(state, state.after, now.node);

  // "Or null" written around a schema belongs to this position; written in the schema, to the schema (below).
  if (was.nullable !== now.nullable && wasShape.nullable === nowShape.nullable && !wasShape.nullable) {
    reportNullable(state, direction, now.nullable, after.path);
  }

  let compared = state.seen[direction].get(was.node);
  if (!compared) {
    compared = new WeakSet();
    state.seen[direction].set(was.node, compared);
  }
  if (compared.has(now.node)) {
    return;
  }
  compared.add(now.node);

  if (wasShape.nullable !== nowShape.nullable) {
    reportNullable(state, direction, nowShape.nullable, now.path);
  }
  if (annotationsDiffer(wasShape.schema, nowShape.schema)) {
    compatible(state, "documentation.changed", now.path, "The schema's documentation changed.");
  }
  // After a change of type the rest would be noise: every property removed, every constraint gone.
  if (!compareTypes(state, direction, wasShape, nowShape, now.path)) {
    return;
  }
  compareValues(state, direction, wasShape, nowShape, now.path);
  compareConstraints(state, direction, wasShape.schema, nowShape.schema, now.path);
  compareProperties(state, direction, was, wasShape, now, nowShape);
  if (wasShape.schema.items !== undefined || nowShape.schema.items !== undefined) {
    compareSchema(
      state,
      direction,
      { node: wasShape.schema.items, path: pointerTo(was.path, "items") },
      { node: nowShape.schema.items, path: pointerTo(now.path, "items") },
    );
  }
  compareVariants(state, direction, was, wasShape, now, nowShape);
  for (const keyword of opaqueKeywords) {
    if (!jsonEqual(wasShape.schema[keyword], nowShape.schema[keyword])) {
      const message = `${subjectOf(direction)} schema: "${keyword}" changed, which this comparison does not analyse.`;
      breaking(state, `${direction}.schema.changed`, pointerTo(now.path, keyword), message);
    }
  }
}

function subjectOf(direction: Direction): string {
  return direction === "request" ? "Request" : "Response";
}

function reportNullable(state: DiffState, direction: Direction, nullable: boolean, path: string): void {
  // A request that accepts less, or a response that may hold more, breaks a client.
  const breaks = direction === "request" ? !nullable : nullable;
  const message =
    direction === "request"
      ? `Request value ${nullable ? "may now be null" : "may no longer be null"}.`
      : `Response value ${nullable ? "may now be null" : "is no longer null"}.`;
  (breaks ? breaking : compatible)(state, `${direction}.nullable.${nullable ? "added" : "removed"}`, path, message);
}

function accepts(types: Set<string>, type: string): boolean {
  return types.has(type) || (type === "integer" && types.has("number"));
}

function describeTypes(types: Set<string> | undefined): string {
  return types ? [...types].sort().join(" | ") || "null" : "any";
}

/** The types an enum without a type allows: those of its values. */
function typesOfValues(values: unknown[] | undefined): Set<string> | undefined {
  return (
    values &&
    new Set(
      values.map((value) => (Number.isInteger(value) ? "integer" : Array.isArray(value) ? "array" : typeof value)),
    )
  );
}

/** Reports a change of type; false when the two are different enough that comparing the rest would mean nothing. */
function compareTypes(state: DiffState, direction: Direction, was: Shape, now: Shape, path: string): boolean {
  // Between two enums, comparing the values (next) says all there is to say.
  if (was.values && now.values && !(was.types && now.types)) {
    return true;
  }
  const wasTypes = was.types ?? typesOfValues(was.values);
  const nowTypes = now.types ?? typesOfValues(now.values);
  const wide = direction === "request" ? nowTypes : wasTypes;
  const narrow = direction === "request" ? wasTypes : nowTypes;
  // Each type of the side that must fit has to be one the other side takes.
  const fits = !wide || (narrow !== undefined && [...narrow].every((type) => accepts(wide, type)));
  const message = `${subjectOf(direction)} type is ${describeTypes(nowTypes)}, and was ${describeTypes(wasTypes)}.`;
  if (!fits) {
    breaking(state, `${direction}.type.changed`, path, message);
    return false;
  }
  if (describeTypes(wasTypes) !== describeTypes(nowTypes)) {
    compatible(state, `${direction}.type.${direction === "request" ? "widened" : "narrowed"}`, path, message);
  }
  return true;
}

function compareValues(state: DiffState, direction: Direction, was: Shape, now: Shape, path: string): void {
  const missing = (from: unknown[] | undefined, inside: unknown[] | undefined): unknown[] | "all" | undefined => {
    if (!inside) {
      return undefined;
    }
    if (!from) {
      return "all";
    }
    const lost = from.filter((value) => !inside.some((other) => jsonEqual(value, other)));
    return lost.length > 0 ? lost : undefined;
  };
  const list = (values: unknown[] | "all"): string =>
    values === "all" ? "" : `: ${values.map((value) => JSON.stringify(value)).join(", ")}`;
  // Values the old schema allowed and the new does not, and the reverse.
  const narrowed = missing(was.values, now.values);
  const widened = missing(now.values, was.values);
  if (narrowed) {
    const message =
      narrowed === "all"
        ? `${subjectOf(direction)} value is now limited to an enum.`
        : `${subjectOf(direction)} enum lost values${list(narrowed)}.`;
    (direction === "request" ? breaking : compatible)(state, `${direction}.enum.narrowed`, path, message);
  }
  if (widened) {
    const message =
      widened === "all"
        ? `${subjectOf(direction)} value is no longer limited to an enum.`
        : `${subjectOf(direction)} enum gained values${list(widened)}.`;
    (direction === "request" ? compatible : breaking)(state, `${direction}.enum.widened`, path, message);
  }
}

interface Bound {
  value: number;
  exclusive: boolean;
}

// OpenAPI 3.0 writes an exclusive bound as a flag beside minimum/maximum; 3.1 as its own number.
function bound(schema: Json, keyword: "minimum" | "maximum"): Bound | undefined {
  const exclusiveKeyword = keyword === "minimum" ? "exclusiveMinimum" : "exclusiveMaximum";
  const inclusive = schema[keyword];
  const exclusive = schema[exclusiveKeyword];
  const bounds: Bound[] = [];
  if (typeof inclusive === "number") {
    bounds.push({ value: inclusive, exclusive: exclusive === true });
  }
  if (typeof exclusive === "number") {
    bounds.push({ value: exclusive, exclusive: true });
  }
  const sign = keyword === "minimum" ? 1 : -1;
  return bounds.sort(
    (left, right) => sign * (right.value - left.value) || Number(right.exclusive) - Number(left.exclusive),
  )[0];
}

/** 1 when `now` allows less than `was`, -1 when it allows more, 0 when the same. */
function compareBound(was: Bound | undefined, now: Bound | undefined, keyword: "minimum" | "maximum"): number {
  if (!was || !now) {
    return was ? -1 : now ? 1 : 0;
  }
  const sign = keyword === "minimum" ? 1 : -1;
  return Math.sign(sign * (now.value - was.value)) || Number(now.exclusive) - Number(was.exclusive);
}

function compareConstraints(state: DiffState, direction: Direction, was: Json, now: Json, path: string): void {
  const report = (keyword: string, tightened: number): void => {
    if (tightened === 0) {
      return;
    }
    const show = (value: unknown): string => (value === undefined ? "unset" : JSON.stringify(value));
    const change = tightened > 0 ? "tightened" : "loosened";
    const message = `${subjectOf(direction)} "${keyword}" is ${show(now[keyword])}, and was ${show(was[keyword])}.`;
    const breaks = direction === "request" && tightened > 0;
    (breaks ? breaking : compatible)(state, `${direction}.constraint.${change}`, pointerTo(path, keyword), message);
  };
  for (const keyword of ["minimum", "maximum"] as const) {
    report(keyword, compareBound(bound(was, keyword), bound(now, keyword), keyword));
  }
  const count = (value: unknown, fallback: number): number => (typeof value === "number" ? value : fallback);
  const order = (left: number, right: number): number => (left === right ? 0 : left > right ? 1 : -1);
  for (const keyword of ["minLength", "minItems", "minProperties"]) {
    report(keyword, order(count(now[keyword], 0), count(was[keyword], 0)));
  }
  for (const keyword of ["maxLength", "maxItems", "maxProperties"]) {
    report(keyword, order(count(was[keyword], Infinity), count(now[keyword], Infinity)));
  }
  // Whether one pattern or multiple allows less than another cannot be told, so any new or changed one counts as less.
  for (const keyword of ["pattern", "multipleOf"]) {
    if (!jsonEqual(was[keyword], now[keyword])) {
      report(keyword, now[keyword] === undefined ? -1 : 1);
    }
  }
  const rules = (schema: Json): Set<string> =>
    new Set(
      (Array.isArray(schema["x-validations"]) ? schema["x-validations"] : []).map((item) =>
        String(asRecord(item)?.rule),
      ),
    );
  const beforeRules = rules(was);
  const afterRules = rules(now);
  if ([...afterRules].some((rule) => !beforeRules.has(rule))) {
    report("x-validations", 1);
  } else if ([...beforeRules].some((rule) => !afterRules.has(rule))) {
    report("x-validations", -1);
  } else if (!jsonEqual(was["x-validations"], now["x-validations"])) {
    compatible(
      state,
      "documentation.changed",
      pointerTo(path, "x-validations"),
      "Validation messages or order changed.",
    );
  }
  report("uniqueItems", Number(now.uniqueItems === true) - Number(was.uniqueItems === true));
  if (was.format !== now.format) {
    // A client parses a response by its format (a date, say), so losing or changing one breaks it.
    if (direction === "response" && was.format !== undefined) {
      const message = `Response format is ${String(now.format ?? "unset")}, and was ${String(was.format)}.`;
      breaking(state, "response.format.changed", pointerTo(path, "format"), message);
    } else {
      report("format", now.format === undefined ? -1 : 1);
    }
  }
}

// A read-only property is not part of a request, nor a write-only one of a response.
function isVisible(document: Json, direction: Direction, node: unknown): boolean {
  const schema = deref(document, node, "")?.value;
  return direction === "request" ? schema?.readOnly !== true : schema?.writeOnly !== true;
}

type Additional = "open" | "closed" | "typed";

function additionalKind(schema: Json): Additional {
  const value = schema.additionalProperties;
  return value === false ? "closed" : asRecord(value) ? "typed" : "open";
}

function compareProperties(
  state: DiffState,
  direction: Direction,
  was: Located,
  wasShape: Shape,
  now: Located,
  nowShape: Shape,
): void {
  const subject = subjectOf(direction);
  const visible = (document: Json, shape: Shape, name: string): boolean =>
    shape.properties.has(name) && isVisible(document, direction, shape.properties.get(name));
  for (const name of new Set([...wasShape.properties.keys(), ...nowShape.properties.keys()])) {
    const path = pointerTo(now.path, "properties", name);
    const had = visible(state.before, wasShape, name);
    const has = visible(state.after, nowShape, name);
    if (had && !has) {
      const message =
        direction === "request"
          ? `Request property "${name}" is no longer accepted.`
          : `Response property "${name}" was removed.`;
      breaking(state, `${direction}.property.removed`, path, message);
    } else if (!had && has) {
      if (direction === "request" && nowShape.required.has(name)) {
        const message = `Request property "${name}" was added and is required.`;
        breaking(state, "request.property.added.required", path, message);
      } else {
        compatible(state, `${direction}.property.added`, path, `${subject} property "${name}" was added.`);
      }
    }
    if (!had || !has) {
      continue;
    }
    const wasRequired = wasShape.required.has(name);
    const isRequiredNow = nowShape.required.has(name);
    if (wasRequired !== isRequiredNow) {
      // A request that demands more, or a response that promises less, breaks a client.
      const breaks = direction === "request" ? isRequiredNow : !isRequiredNow;
      const code = `${direction}.property.${isRequiredNow ? "required" : "optional"}`;
      const message = `${subject} property "${name}" became ${isRequiredNow ? "required" : "optional"}.`;
      (breaks ? breaking : compatible)(state, code, path, message);
    }
    compareSchema(
      state,
      direction,
      { node: wasShape.properties.get(name), path: pointerTo(was.path, "properties", name) },
      { node: nowShape.properties.get(name), path },
    );
  }

  const path = pointerTo(now.path, "additionalProperties");
  const wasKind = additionalKind(wasShape.schema);
  const nowKind = additionalKind(nowShape.schema);
  if (wasKind === "typed" && nowKind === "typed") {
    compareSchema(
      state,
      direction,
      { node: wasShape.schema.additionalProperties, path: pointerTo(was.path, "additionalProperties") },
      { node: nowShape.schema.additionalProperties, path },
    );
  } else if (wasKind !== nowKind) {
    const openness: Record<Additional, number> = { closed: 0, typed: 1, open: 2 };
    const loosened = openness[nowKind] > openness[wasKind];
    // Fewer fields accepted breaks a caller; values of unknown fields losing their type breaks a reader.
    const breaks = direction === "request" ? !loosened : wasKind === "typed" && nowKind === "open";
    const code = `${direction}.additionalProperties.${loosened ? "loosened" : "tightened"}`;
    const message = `${subject} fields beyond the named ones are now ${nowKind}, and were ${wasKind}.`;
    (breaks ? breaking : compatible)(state, code, path, message);
  }
}

// ---- oneOf / anyOf

interface Variant extends SchemaSide {
  key?: string;
}

function refName(node: unknown): string | undefined {
  const ref = asRecord(node)?.$ref;
  return typeof ref === "string" ? ref.slice(ref.lastIndexOf("/") + 1) : undefined;
}

function variantsOf(state: DiffState, document: Json, shape: Shape, base: string): Variant[] {
  const variants = shape.variants!;
  const property = variants.discriminator?.propertyName;
  const mapping = asRecord(variants.discriminator?.mapping) ?? {};
  return variants.nodes.map(({ node, index }) => {
    const path = pointerTo(base, variants.keyword, index);
    const ref = asRecord(node)?.$ref;
    let key: string | undefined;
    if (typeof property === "string") {
      // The value that selects the variant: as mapped, else as the variant itself pins it.
      const mapped = Object.keys(mapping).filter((value) => mapping[value] === ref || mapping[value] === refName(node));
      if (typeof ref === "string" && mapped.length > 0) {
        key = mapped.sort().join("|");
      } else {
        const tag = shapeOf(state, document, locate(document, { node, path }).node).properties.get(property);
        const values = shapeOf(state, document, locate(document, { node: tag, path }).node).values;
        key = values?.length === 1 ? String(values[0]) : undefined;
      }
    }
    key ??= refName(node);
    if (key === undefined && typeof asRecord(node)?.title === "string") {
      key = asRecord(node)!.title as string;
    }
    return { node, path, key };
  });
}

function hasDistinctKeys(variants: Variant[]): boolean {
  return (
    variants.every((variant) => variant.key !== undefined) &&
    new Set(variants.map((v) => v.key)).size === variants.length
  );
}

/** Whether two schemas compare without a difference a client could notice. */
function isSameSchema(state: DiffState, direction: Direction, before: SchemaSide, after: SchemaSide): boolean {
  const was = locate(state.before, before).node;
  const now = locate(state.after, after).node;
  if (state.probing.some((pair) => pair.was === was && pair.now === now)) {
    return true;
  }
  const probe: DiffState = {
    ...state,
    changes: [],
    seen: { request: new WeakMap(), response: new WeakMap() },
    probing: [...state.probing, { was, now }],
  };
  compareSchema(probe, direction, before, after);
  return probe.changes.every((change) => change.code === "documentation.changed");
}

function compareVariants(
  state: DiffState,
  direction: Direction,
  was: Located,
  wasShape: Shape,
  now: Located,
  nowShape: Shape,
): void {
  const subject = subjectOf(direction);
  if (!wasShape.variants && !nowShape.variants) {
    return;
  }
  if (!wasShape.variants || !nowShape.variants) {
    const { keyword } = (wasShape.variants ?? nowShape.variants)!;
    const message = `${subject} schema ${nowShape.variants ? "became" : "is no longer"} a choice of schemas (${keyword}), which this comparison does not analyse.`;
    breaking(state, `${direction}.schema.changed`, pointerTo(now.path, keyword), message);
    return;
  }
  if (!jsonEqual(wasShape.variants.discriminator?.propertyName, nowShape.variants.discriminator?.propertyName)) {
    const message = `${subject} schema: the discriminator property changed.`;
    breaking(state, `${direction}.schema.changed`, pointerTo(now.path, "discriminator"), message);
  }
  const wasVariants = variantsOf(state, state.before, wasShape, was.path);
  const nowVariants = variantsOf(state, state.after, nowShape, now.path);
  const pairs: [Variant, Variant][] = [];
  let removed: Variant[];
  let added: Variant[];
  if (hasDistinctKeys(wasVariants) && hasDistinctKeys(nowVariants)) {
    removed = [];
    for (const variant of wasVariants) {
      const match = nowVariants.find((other) => other.key === variant.key);
      if (match) {
        pairs.push([variant, match]);
      } else {
        removed.push(variant);
      }
    }
    added = nowVariants.filter((variant) => !pairs.some(([, match]) => match === variant));
    // A variant whose name changed and nothing else (a renamed component) is still the same variant.
    for (const variant of [...removed]) {
      const match = added.find((other) => isSameSchema(state, direction, variant, other));
      if (match) {
        pairs.push([variant, match]);
        removed = removed.filter((other) => other !== variant);
        added = added.filter((other) => other !== match);
      }
    }
  } else {
    const shared = Math.min(wasVariants.length, nowVariants.length);
    for (let index = 0; index < shared; index += 1) {
      pairs.push([wasVariants[index]!, nowVariants[index]!]);
    }
    removed = wasVariants.slice(shared);
    added = nowVariants.slice(shared);
  }
  const name = (variant: Variant, index: number): string => variant.key ?? `#${index + 1}`;
  for (const variant of removed) {
    const message = `${subject} variant ${name(variant, wasVariants.indexOf(variant))} was removed.`;
    const path = pointerTo(now.path, nowShape.variants.keyword);
    (direction === "request" ? breaking : compatible)(state, `${direction}.variant.removed`, path, message);
  }
  for (const variant of added) {
    const message = `${subject} variant ${name(variant, nowVariants.indexOf(variant))} was added.`;
    (direction === "request" ? compatible : breaking)(state, `${direction}.variant.added`, variant.path, message);
  }
  for (const [before, after] of pairs) {
    compareSchema(state, direction, before, after);
  }
}
