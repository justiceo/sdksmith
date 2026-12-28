import { type HttpMethod, operationEntries } from "./core.js";
import { asRecord } from "./emit.js";
import { resolveMediaTypes, listPathItems, pointerTo, resolvePointer } from "./json.js";

export interface LintIssue {
  rule: string;
  message: string;
  /** JSON pointer to what the issue is about. */
  path: string;
  /** The file that defines it, when the document's source is known. */
  file?: string;
}

export type LintReport = Omit<LintIssue, "file">;

export interface LintOperation {
  method: HttpMethod;
  /** The path template, such as "/pets/{petId}". */
  path: string;
  /** JSON pointer to the operation. */
  pointer: string;
  operation: Record<string, unknown>;
  pathItem: Record<string, unknown>;
  file?: string;
}

export interface LintContext {
  /** The file that defines the value at a JSON pointer, when the document's source is known. */
  fileOf(pointer: string): string | undefined;
  operations: LintOperation[];
}

/** A house rule: looks at the document and reports what breaks the rule. */
export type LintRule = (
  document: Record<string, unknown>,
  report: (issue: LintReport) => void,
  context: LintContext,
) => void;

/** Every rule is off until it is given a value. */
export interface LintRules {
  /**
   * "required": every operation has an operationId that is unique and a valid identifier. With a prefix, it also
   * starts with its file's base name or its first tag, in camel case ("domain-dns" gives "domainDns...").
   */
  operationId?: "required" | { prefix: "file" | "tag" };
  /** "required": at least one tag. "file": exactly one, equal to the base name of the file the operation is in. */
  tag?: "file" | "required";
  /** Every operation has a summary. */
  summary?: boolean;
  security?: {
    /** The scheme names an operation (or the document) may require; `*` stands for any run of characters. */
    allowed?: string[];
    /** Every operation states its own `security` instead of inheriting the document's. */
    explicit?: boolean;
  };
  responses?: {
    /** The only status keys an operation may document. */
    allow?: string[];
    /** Status keys every operation must document. */
    require?: string[];
  };
  /** A JSON request body is an object (and so can grow fields compatibly). */
  requestBody?: "object";
  /** No name is shared between an operation's body fields, query parameters and path parameters. */
  inputNames?: "distinct";
  /** Schema keywords that may not be used, such as "allOf" or "not". */
  keywords?: { forbid: string[] };
  /** The only `x-` extensions that may be used. */
  extensions?: { allow: string[] };
  /** A regular expression every path matches. */
  paths?: { pattern: string };
  custom?: LintRule[];
}

export interface LintSource {
  /** The file that defines the value at a JSON pointer. The rules that go by file need it. */
  fileOf?(pointer: string): string | undefined;
}

const ruleNames = new Set<string>([
  "operationId",
  "tag",
  "summary",
  "security",
  "responses",
  "requestBody",
  "inputNames",
  "keywords",
  "extensions",
  "paths",
  "custom",
]);

/** Checks a document against the rules given; an empty result means it follows all of them. */
export function lintOpenApiDocument(document: unknown, rules: LintRules, source: LintSource = {}): LintIssue[] {
  for (const name of Object.keys(rules)) {
    if (!ruleNames.has(name)) {
      throw new Error(`Unknown lint rule: ${name}`);
    }
  }
  const byFile = rules.tag === "file" || (typeof rules.operationId === "object" && rules.operationId.prefix === "file");
  if (byFile && !source.fileOf) {
    throw new Error("Lint rules that go by file need to know which file each operation is in (fileOf).");
  }
  const root = asRecord(document);
  if (!root) {
    return [{ rule: "document", message: "The document is not an object.", path: "#" }];
  }
  const fileOf = source.fileOf ?? (() => undefined);
  const operations = listOperations(resolveMediaTypes(root), fileOf);
  const reports: LintReport[] = [];
  const report = (issue: LintReport): void => {
    reports.push(issue);
  };

  checkOperationIds(operations, rules.operationId, report);
  for (const item of operations) {
    checkTag(item, rules.tag, report);
    if (rules.summary && !isText(item.operation.summary)) {
      report({ rule: "summary", message: "The operation has no summary.", path: item.pointer });
    }
    checkOperationSecurity(item, rules.security, report);
    checkResponses(item, rules.responses, report);
    if (rules.requestBody === "object") {
      checkRequestBody(root, item, report);
    }
    if (rules.inputNames === "distinct") {
      checkInputNames(root, item, report);
    }
  }
  checkDocumentSecurity(root, rules.security, report);
  if (rules.paths) {
    checkPaths(root, rules.paths.pattern, report);
  }
  if (rules.keywords) {
    checkKeywords(root, new Set(rules.keywords.forbid), report);
  }
  if (rules.extensions) {
    checkExtensions(root, "#", "object", new Set(rules.extensions.allow), report);
  }
  for (const rule of rules.custom ?? []) {
    rule(root, report, { fileOf, operations });
  }

  return reports
    .map((issue): LintIssue => {
      const file = fileOf(issue.path);
      return file === undefined ? issue : { ...issue, file };
    })
    .sort(
      (left, right) =>
        compareText(left.file ?? "", right.file ?? "") ||
        compareText(left.path, right.path) ||
        compareText(left.rule, right.rule),
    );
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function listOperations(
  root: Record<string, unknown>,
  fileOf: (pointer: string) => string | undefined,
): LintOperation[] {
  const operations: LintOperation[] = [];
  for (const [path, pathItem] of listPathItems(root)) {
    for (const { method, operation, segments } of operationEntries(pathItem)) {
      const pointer = pointerTo("#/paths", path, ...segments);
      operations.push({ method, path, pointer, operation, pathItem, file: fileOf(pointer) });
    }
  }
  return operations;
}

function describeOperation(item: LintOperation): string {
  return `${item.method.toUpperCase()} ${item.path}`;
}

/** "api/domain-dns.yaml" is "domain-dns". */
function fileBaseName(file: string): string {
  const name = file.slice(Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\")) + 1);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

function camelCase(value: string): string {
  return value
    .split(/[^A-Za-z0-9]+/)
    .filter((word) => word.length > 0)
    .map((word, index) => (index === 0 ? word[0]!.toLowerCase() : word[0]!.toUpperCase()) + word.slice(1))
    .join("");
}

// "auth" is a prefix of "authLogin" and of "auth", but not of "authorize": the prefix ends at a word boundary.
function hasWordPrefix(value: string, prefix: string): boolean {
  return value.startsWith(prefix) && !/^[a-z]/.test(value.slice(prefix.length));
}

function checkOperationIds(
  operations: LintOperation[],
  rule: LintRules["operationId"],
  report: (issue: LintReport) => void,
): void {
  if (!rule) {
    return;
  }
  const firstUse = new Map<string, LintOperation>();
  for (const item of operations) {
    const id = item.operation.operationId;
    if (!isText(id)) {
      report({ rule: "operationId", message: "The operation has no operationId.", path: item.pointer });
      continue;
    }
    const path = pointerTo(item.pointer, "operationId");
    if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(id)) {
      report({ rule: "operationId", message: `"${id}" is not a valid identifier.`, path });
    }
    const first = firstUse.get(id);
    if (first) {
      report({ rule: "operationId", message: `"${id}" is also the operationId of ${describeOperation(first)}.`, path });
    } else {
      firstUse.set(id, item);
    }
    if (typeof rule !== "object") {
      continue;
    }
    const tags = Array.isArray(item.operation.tags) ? item.operation.tags : [];
    const named = rule.prefix === "file" ? item.file && fileBaseName(item.file) : tags.find(isText);
    if (!named) {
      report({ rule: "operationId", message: `The operation has no ${rule.prefix} to take its prefix from.`, path });
    } else if (!hasWordPrefix(id, camelCase(named))) {
      const message = `"${id}" must start with "${camelCase(named)}", after its ${rule.prefix}.`;
      report({ rule: "operationId", message, path });
    }
  }
}

function checkTag(item: LintOperation, rule: LintRules["tag"], report: (issue: LintReport) => void): void {
  if (!rule) {
    return;
  }
  const tags = Array.isArray(item.operation.tags) ? item.operation.tags.filter(isText) : [];
  if (rule === "required") {
    if (tags.length === 0) {
      report({ rule: "tag", message: "The operation has no tag.", path: item.pointer });
    }
    return;
  }
  const expected = item.file === undefined ? undefined : fileBaseName(item.file);
  if (tags.length !== 1 || tags[0] !== expected) {
    const message = `The operation's tags must be exactly ["${expected ?? "?"}"], after its file.`;
    report({ rule: "tag", message, path: item.pointer });
  }
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// In an allowed name, `*` stands for any run of characters: "*Signature" allows every provider's signature scheme.
function schemeMatcher(allowed: string[]): (name: string) => boolean {
  const patterns = allowed.map((name) => new RegExp(`^${name.split("*").map(escapeRegExp).join(".*")}$`));
  return (name) => patterns.some((pattern) => pattern.test(name));
}

function checkSecurityRequirements(
  security: unknown,
  path: string,
  allowed: string[],
  report: (issue: LintReport) => void,
): void {
  if (!Array.isArray(security)) {
    return;
  }
  const isAllowed = schemeMatcher(allowed);
  security.forEach((requirement, index) => {
    for (const name of Object.keys(asRecord(requirement) ?? {})) {
      if (!isAllowed(name)) {
        const message = `The security scheme "${name}" is not one of: ${allowed.join(", ")}.`;
        report({ rule: "security", message, path: pointerTo(path, index, name) });
      }
    }
  });
}

function checkOperationSecurity(
  item: LintOperation,
  rule: LintRules["security"],
  report: (issue: LintReport) => void,
): void {
  if (!rule) {
    return;
  }
  if (rule.explicit && !Array.isArray(item.operation.security)) {
    report({ rule: "security", message: "The operation does not state its own security.", path: item.pointer });
  }
  if (rule.allowed) {
    checkSecurityRequirements(item.operation.security, pointerTo(item.pointer, "security"), rule.allowed, report);
  }
}

function checkDocumentSecurity(
  root: Record<string, unknown>,
  rule: LintRules["security"],
  report: (issue: LintReport) => void,
): void {
  if (rule?.allowed) {
    checkSecurityRequirements(root.security, "#/security", rule.allowed, report);
  }
}

function checkResponses(item: LintOperation, rule: LintRules["responses"], report: (issue: LintReport) => void): void {
  if (!rule) {
    return;
  }
  const statuses = Object.keys(asRecord(item.operation.responses) ?? {}).filter((key) => !key.startsWith("x-"));
  const path = pointerTo(item.pointer, "responses");
  for (const status of rule.allow ? statuses : []) {
    if (!rule.allow!.includes(status)) {
      const message = `The response "${status}" is not one of: ${rule.allow!.join(", ")}.`;
      report({ rule: "responses", message, path: pointerTo(path, status) });
    }
  }
  for (const status of rule.require ?? []) {
    if (!statuses.includes(status)) {
      report({ rule: "responses", message: `The operation has no "${status}" response.`, path });
    }
  }
}

function checkPaths(root: Record<string, unknown>, pattern: string, report: (issue: LintReport) => void): void {
  const expression = new RegExp(pattern);
  for (const path of Object.keys(asRecord(root.paths) ?? {})) {
    if (!path.startsWith("x-") && !expression.test(path)) {
      report({ rule: "paths", message: `The path does not match ${pattern}.`, path: pointerTo("#/paths", path) });
    }
  }
}

const MAX_REF_DEPTH = 32;

/** Follows `$ref`s to the object they name; a chain that loops or leads nowhere resolves to nothing. */
function deref(root: Record<string, unknown>, value: unknown): Record<string, unknown> | undefined {
  let current = asRecord(value);
  for (let depth = 0; current && typeof current.$ref === "string"; depth += 1) {
    if (depth >= MAX_REF_DEPTH) {
      return undefined;
    }
    current = asRecord(resolvePointer(root, current.$ref));
  }
  return current;
}

function isJsonMediaType(mediaType: string): boolean {
  const essence = mediaType.split(";")[0]!.trim().toLowerCase();
  return essence === "application/json" || essence.endsWith("+json");
}

/** The schemas of an operation's JSON request bodies, each with the pointer it is written at. */
function jsonBodySchemas(root: Record<string, unknown>, item: LintOperation): { schema: unknown; path: string }[] {
  const written = asRecord(item.operation.requestBody);
  const body = deref(root, written);
  const basePath =
    typeof written?.$ref === "string" && written.$ref.startsWith("#/")
      ? written.$ref
      : pointerTo(item.pointer, "requestBody");
  return Object.entries(asRecord(body?.content) ?? {})
    .filter(([mediaType]) => isJsonMediaType(mediaType))
    .map(([mediaType, media]) => ({
      schema: asRecord(media)?.schema,
      path: pointerTo(basePath, "content", mediaType, "schema"),
    }));
}

function isObjectSchema(root: Record<string, unknown>, value: unknown, depth = 0): boolean {
  const schema = deref(root, value);
  if (!schema || depth > MAX_REF_DEPTH) {
    return false;
  }
  if (schema.type !== undefined) {
    return schema.type === "object";
  }
  if (asRecord(schema.properties)) {
    return true;
  }
  for (const keyword of ["allOf", "oneOf", "anyOf"] as const) {
    const members = schema[keyword];
    if (Array.isArray(members) && members.length > 0) {
      return members.every((member) => isObjectSchema(root, member, depth + 1));
    }
  }
  return false;
}

function checkRequestBody(
  root: Record<string, unknown>,
  item: LintOperation,
  report: (issue: LintReport) => void,
): void {
  for (const body of jsonBodySchemas(root, item)) {
    if (!isObjectSchema(root, body.schema)) {
      report({ rule: "requestBody", message: "The JSON request body is not an object.", path: body.path });
    }
  }
}

function propertyNames(root: Record<string, unknown>, value: unknown, names: Set<string>, depth = 0): void {
  const schema = deref(root, value);
  if (!schema || depth > MAX_REF_DEPTH) {
    return;
  }
  for (const name of Object.keys(asRecord(schema.properties) ?? {})) {
    names.add(name);
  }
  for (const keyword of ["allOf", "oneOf", "anyOf"] as const) {
    const members = schema[keyword];
    for (const member of Array.isArray(members) ? members : []) {
      propertyNames(root, member, names, depth + 1);
    }
  }
}

function checkInputNames(
  root: Record<string, unknown>,
  item: LintOperation,
  report: (issue: LintReport) => void,
): void {
  const places = new Map<string, Set<string>>();
  const add = (name: string, place: string): void => {
    places.set(name, (places.get(name) ?? new Set()).add(place));
  };
  const parameters = [item.pathItem.parameters, item.operation.parameters].flatMap((list) =>
    Array.isArray(list) ? list : [],
  );
  for (const written of parameters) {
    const parameter = deref(root, written);
    if (typeof parameter?.name === "string" && (parameter.in === "path" || parameter.in === "query")) {
      add(parameter.name, `a ${parameter.in} parameter`);
    }
  }
  const bodyNames = new Set<string>();
  for (const body of jsonBodySchemas(root, item)) {
    propertyNames(root, body.schema, bodyNames);
  }
  for (const name of bodyNames) {
    add(name, "a body field");
  }
  for (const [name, found] of places) {
    if (found.size > 1) {
      const message = `"${name}" is ${[...found].join(" and ")}.`;
      report({ rule: "inputNames", message, path: item.pointer });
    }
  }
}

type SchemaVisitor = (schema: Record<string, unknown>, path: string) => void;

const schemaMapKeywords = ["properties", "patternProperties", "$defs", "definitions", "dependentSchemas"];
const schemaListKeywords = ["allOf", "anyOf", "oneOf", "prefixItems"];
const schemaValueKeywords = [
  "additionalProperties",
  "items",
  "not",
  "if",
  "then",
  "else",
  "contains",
  "propertyNames",
  "unevaluatedProperties",
  "unevaluatedItems",
];

// Visits a schema and the schemas written inside it. `$ref`s are not followed: what they name is visited where it is
// written, so each schema is seen once.
function visitSchema(value: unknown, path: string, visit: SchemaVisitor): void {
  const schema = asRecord(value);
  if (!schema) {
    return;
  }
  visit(schema, path);
  for (const keyword of schemaMapKeywords) {
    for (const [name, member] of Object.entries(asRecord(schema[keyword]) ?? {})) {
      visitSchema(member, pointerTo(path, keyword, name), visit);
    }
  }
  for (const keyword of schemaListKeywords) {
    const members = schema[keyword];
    (Array.isArray(members) ? members : []).forEach((member, index) => {
      visitSchema(member, pointerTo(path, keyword, index), visit);
    });
  }
  for (const keyword of schemaValueKeywords) {
    visitSchema(schema[keyword], pointerTo(path, keyword), visit);
  }
}

function visitContent(value: unknown, path: string, visit: SchemaVisitor): void {
  for (const [mediaType, media] of Object.entries(asRecord(value) ?? {})) {
    for (const key of ["schema", "itemSchema"]) {
      visitSchema(asRecord(media)?.[key], pointerTo(path, mediaType, key), visit);
    }
  }
}

// Parameters and headers hold a schema the same two ways.
function visitParameter(value: unknown, path: string, visit: SchemaVisitor): void {
  const parameter = asRecord(value);
  visitSchema(parameter?.schema, pointerTo(path, "schema"), visit);
  visitContent(parameter?.content, pointerTo(path, "content"), visit);
}

function visitResponse(value: unknown, path: string, visit: SchemaVisitor): void {
  const response = asRecord(value);
  visitContent(response?.content, pointerTo(path, "content"), visit);
  for (const [name, header] of Object.entries(asRecord(response?.headers) ?? {})) {
    visitParameter(header, pointerTo(path, "headers", name), visit);
  }
}

function visitPathItem(value: unknown, path: string, visit: SchemaVisitor): void {
  const pathItem = asRecord(value);
  if (!pathItem) {
    return;
  }
  const visitParameters = (list: unknown, base: string): void => {
    (Array.isArray(list) ? list : []).forEach((parameter, index) => {
      visitParameter(parameter, pointerTo(base, "parameters", index), visit);
    });
  };
  visitParameters(pathItem.parameters, path);
  for (const { operation, segments } of operationEntries(pathItem)) {
    const base = pointerTo(path, ...segments);
    visitParameters(operation.parameters, base);
    visitContent(asRecord(operation.requestBody)?.content, pointerTo(base, "requestBody", "content"), visit);
    for (const [status, response] of Object.entries(asRecord(operation.responses) ?? {})) {
      visitResponse(response, pointerTo(base, "responses", status), visit);
    }
  }
}

function visitDocumentSchemas(root: Record<string, unknown>, visit: SchemaVisitor): void {
  const components = asRecord(root.components) ?? {};
  const each = (section: string, visitMember: (value: unknown, path: string, visit: SchemaVisitor) => void): void => {
    for (const [name, member] of Object.entries(asRecord(components[section]) ?? {})) {
      visitMember(member, pointerTo("#/components", section, name), visit);
    }
  };
  each("schemas", visitSchema);
  each("mediaTypes", (value, path) => {
    for (const key of ["schema", "itemSchema"]) {
      visitSchema(asRecord(value)?.[key], pointerTo(path, key), visit);
    }
  });
  each("parameters", visitParameter);
  each("headers", visitParameter);
  each("requestBodies", (value, path) => visitContent(asRecord(value)?.content, pointerTo(path, "content"), visit));
  each("responses", visitResponse);
  each("pathItems", visitPathItem);
  for (const key of ["paths", "webhooks"]) {
    for (const [name, pathItem] of Object.entries(asRecord(root[key]) ?? {})) {
      visitPathItem(pathItem, pointerTo("#", key, name), visit);
    }
  }
}

function checkKeywords(
  root: Record<string, unknown>,
  forbidden: Set<string>,
  report: (issue: LintReport) => void,
): void {
  visitDocumentSchemas(root, (schema, path) => {
    for (const keyword of Object.keys(schema)) {
      if (forbidden.has(keyword)) {
        const message = `The keyword "${keyword}" may not be used.`;
        report({ rule: "keywords", message, path: pointerTo(path, keyword) });
      }
    }
  });
}

// Objects whose keys are names someone chose (a property, a header, a component), so a key that starts with "x-" there
// is a name and not an extension.
const nameMapKeys = new Set([
  "properties",
  "patternProperties",
  "$defs",
  "definitions",
  "dependentSchemas",
  "dependentRequired",
  "headers",
  "content",
  "encoding",
  "variables",
  "mapping",
  "scopes",
  "callbacks",
  "links",
  "schemas",
  "parameters",
  "requestBodies",
  "securitySchemes",
  "pathItems",
  "webhooks",
]);
// Keys that hold data rather than OpenAPI objects.
const dataKeys = new Set(["example", "examples", "default", "const", "enum", "security", "required"]);

// "names": every key is a name. "keyed": keys are paths or statuses, and one that starts with "x-" is an extension.
type ObjectKind = "object" | "names" | "keyed";

function checkExtensions(
  value: unknown,
  path: string,
  kind: ObjectKind,
  allowed: Set<string>,
  report: (issue: LintReport) => void,
): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      checkExtensions(item, pointerTo(path, index), "object", allowed, report);
    });
    return;
  }
  const object = asRecord(value);
  if (!object) {
    return;
  }
  for (const [key, member] of Object.entries(object)) {
    const memberPath = pointerTo(path, key);
    if (kind === "names") {
      checkExtensions(member, memberPath, "object", allowed, report);
    } else if (key.startsWith("x-")) {
      // An extension's own contents are whatever it defines them to be.
      if (!allowed.has(key)) {
        report({ rule: "extensions", message: `The extension "${key}" may not be used.`, path: memberPath });
      }
    } else if (kind === "keyed") {
      checkExtensions(member, memberPath, "object", allowed, report);
    } else if (!dataKeys.has(key)) {
      checkExtensions(member, memberPath, memberKind(key, path), allowed, report);
    }
  }
}

function memberKind(key: string, parentPath: string): ObjectKind {
  if (key === "paths") {
    return "keyed";
  }
  if (key === "responses") {
    return parentPath === "#/components" ? "names" : "keyed";
  }
  return nameMapKeys.has(key) ? "names" : "object";
}
