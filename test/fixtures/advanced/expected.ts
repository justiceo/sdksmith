// AUTO-GENERATED FILE. DO NOT EDIT.

import * as z from "zod";

export const openApiMetadata = {
  info: {
    title: "Advanced",
    version: "1.0.0",
  },
  openapi: "3.1.0",
} as const;

const __sdksmithStableJson = (value: unknown): string => {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => __sdksmithStableJson(item)).join(",")}]`;
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object).sort().map((key) => `${JSON.stringify(key)}:${__sdksmithStableJson(object[key])}`).join(",")}}`;
};

const __sdksmithOneOf = (value: unknown, ctx: z.core.$RefinementCtx, schemas: z.ZodType[]): void => {
  let matches = 0;
  for (const schema of schemas) {
    if (schema.safeParse(value).success) matches += 1;
  }
  if (matches !== 1) ctx.addIssue({ code: "custom", message: "Expected exactly one schema to match." });
};

const __sdksmithUniqueItems = (items: unknown[], ctx: z.core.$RefinementCtx): void => {
  const seen = new Set<string>();
  for (const item of items) {
    const key = __sdksmithStableJson(item);
    if (seen.has(key)) {
      ctx.addIssue({ code: "custom", message: "Expected array items to be unique." });
      return;
    }
    seen.add(key);
  }
};

const __sdksmithPropertyNames = (value: Record<string, unknown>, ctx: z.core.$RefinementCtx, schema: z.ZodType): void => {
  for (const key of Object.keys(value)) {
    if (!schema.safeParse(key).success) ctx.addIssue({ code: "custom", path: [key], message: "Object property name did not match the required schema." });
  }
};

const __sdksmithPatternProperties = (value: Record<string, unknown>, ctx: z.core.$RefinementCtx, patterns: Array<[RegExp, z.ZodType]>): void => {
  for (const [key, child] of Object.entries(value)) {
    for (const [pattern, schema] of patterns) {
      if (pattern.test(key) && !schema.safeParse(child).success) ctx.addIssue({ code: "custom", path: [key], message: "Object property did not match its patternProperties schema." });
    }
  }
};

const __sdksmithContains = (items: unknown[], ctx: z.core.$RefinementCtx, schema: z.ZodType, min: number, max: number | undefined): void => {
  let matches = 0;
  for (const item of items) {
    if (schema.safeParse(item).success) matches += 1;
  }
  if (matches < min) ctx.addIssue({ code: "custom", message: `Expected at least ${min} matching array item(s).` });
  if (max !== undefined && matches > max) ctx.addIssue({ code: "custom", message: `Expected at most ${max} matching array item(s).` });
};

const __sdksmithConditional = (value: unknown, ctx: z.core.$RefinementCtx, ifSchema: z.ZodType, thenSchema: z.ZodType | undefined, elseSchema: z.ZodType | undefined): void => {
  const matched = ifSchema.safeParse(value).success;
  if (matched && thenSchema && !thenSchema.safeParse(value).success) ctx.addIssue({ code: "custom", message: "Value did not match the conditional then schema." });
  if (!matched && elseSchema && !elseSchema.safeParse(value).success) ctx.addIssue({ code: "custom", message: "Value did not match the conditional else schema." });
};

const __sdksmithDependentRequired = (value: Record<string, unknown>, ctx: z.core.$RefinementCtx, dependencies: Record<string, string[]>): void => {
  for (const [key, required] of Object.entries(dependencies)) {
    if (!(key in value)) continue;
    for (const requiredKey of required) {
      if (!(requiredKey in value)) ctx.addIssue({ code: "custom", path: [requiredKey], message: `Property ${requiredKey} is required when ${key} is present.` });
    }
  }
};

const __sdksmithDependentSchemas = (value: Record<string, unknown>, ctx: z.core.$RefinementCtx, schemas: Array<[string, z.ZodType]>): void => {
  for (const [key, schema] of schemas) {
    if (key in value && !schema.safeParse(value).success) ctx.addIssue({ code: "custom", path: [key], message: `Object did not match dependent schema for ${key}.` });
  }
};

export const ConditionalValueSchema = /* @__PURE__ */ (() => (z.unknown().superRefine((value, ctx) => __sdksmithConditional(value, ctx, z.object({
  mode: z.literal("strict"),
}), z.object({
  strictValue: z.string(),
}), z.object({
  relaxedValue: z.string(),
}))).pipe(z.object({
  mode: z.string().optional(),
}))))();
export type ConditionalValue = z.infer<typeof ConditionalValueSchema>;

export const ContactChoiceSchema = /* @__PURE__ */ (() => (z.unknown().superRefine((value, ctx) => __sdksmithOneOf(value, ctx, [z.object({
  email: z.email(),
}), z.object({
  phone: z.string(),
})])).pipe(z.union([z.object({
  email: z.email(),
}), z.object({
  phone: z.string(),
})]))))();
export type ContactChoice = z.infer<typeof ContactChoiceSchema>;

export const ContainsNumberSchema = /* @__PURE__ */ (() => (z.array(z.number()).superRefine((items, ctx) => __sdksmithContains(items, ctx, z.int(), 2, 3))))();
export type ContainsNumber = z.infer<typeof ContainsNumberSchema>;

export const DependentSchemaSchema = /* @__PURE__ */ (() => (z.object({
  kind: z.string().optional(),
}).superRefine((value, ctx) => __sdksmithDependentSchemas(value, ctx, [["kind", z.object({
  value: z.string(),
})]]))))();
export type Dependent = z.infer<typeof DependentSchemaSchema>;

export const FlexibleTupleSchema = /* @__PURE__ */ (() => (z.tuple([z.string().optional(), z.int().optional()], z.boolean())))();
export type FlexibleTuple = z.infer<typeof FlexibleTupleSchema>;

export const PatternedMapSchema = /* @__PURE__ */ (() => (z.record(z.string(), z.unknown()).refine((value) => Object.keys(value).length >= 1, { message: "Expected at least 1 properties." }).refine((value) => Object.keys(value).length <= 3, { message: "Expected at most 3 properties." }).superRefine((value, ctx) => __sdksmithPropertyNames(value, ctx, z.string().regex(new RegExp("^[a-z-]+$")))).superRefine((value, ctx) => __sdksmithPatternProperties(value, ctx, [[new RegExp("^x-"), z.int()]])).superRefine((value, ctx) => __sdksmithDependentRequired(value, ctx, {
  "credit-card": ["billing-address"],
}))))();
export type PatternedMap = z.infer<typeof PatternedMapSchema>;

export const UniqueDeepSchema = /* @__PURE__ */ (() => (z.array(z.object({
  id: z.string().optional(),
})).superRefine((items, ctx) => __sdksmithUniqueItems(items, ctx))))();
export type UniqueDeep = z.infer<typeof UniqueDeepSchema>;

export const routes = [] as const;
function routeMethod(method: string): string { return /^(get|put|post|delete|options|head|patch|trace|query)$/i.test(method) ? method.toLowerCase() : method; }
type GeneratedRouteOperation = { method: string; path: string; request?: unknown };
export type RouteOperation = typeof routes[number] extends never ? GeneratedRouteOperation : typeof routes[number];
export type RouteMatchSuccess<Op extends GeneratedRouteOperation = RouteOperation> = { success: true; operation: Op; params: unknown; query: unknown; headers: unknown; cookies: unknown; body: unknown };
export type RouteMatchError<Op extends GeneratedRouteOperation = RouteOperation> =
  | { code: "notFound"; message: string }
  | { code: "validation"; message: string; operation: Op; location: "params" | "query" | "headers" | "cookies" | "body"; issues: z.core.$ZodIssue[] }
  | { code: "body"; message: string; operation: Op; cause: unknown };
export type RouteMatchFailure<Op extends GeneratedRouteOperation = RouteOperation> = { success: false; error: RouteMatchError<Op> };
export type RouteMatchResult<Op extends GeneratedRouteOperation = RouteOperation> = RouteMatchSuccess<Op> | RouteMatchFailure<Op>;
export type RouteRequest = {
  method: string;
  url?: string;
  path?: string;
  originalUrl?: string;
  headers?: unknown;
  query?: unknown;
  cookies?: unknown;
  body?: unknown;
  bodyUsed?: boolean;
  json?: () => Promise<unknown>;
};
type RouteMatcherNode = { operation?: RouteOperation; literals: Record<string, RouteMatcherNode>; param?: { name: string; node: RouteMatcherNode } };
type RouteMatcher = { exact: Record<string, RouteOperation>; dynamic: Record<string, Record<number, RouteMatcherNode>> };
export type RouteCandidate<Op extends GeneratedRouteOperation = RouteOperation> = { operation: Op; params: Record<string, unknown>; decodeFailed: boolean };
export type RouteParseOptions = { readBody?: boolean; body?: z.ZodType };
type RouteValueLocation = "params" | "query" | "headers" | "cookies";
type RouteRequestSchemas = Partial<Record<RouteValueLocation, z.ZodType>> & {
  body?: unknown;
  serialization?: readonly { in: string; name: string; explode?: boolean; contentType?: string; required?: boolean }[];
};
/** What a schema expects of a value that arrives as text. */
type RouteValueKind = "string" | "number" | "boolean" | "other" | { array: RouteValueKind };

const routeMatcher = buildRouteMatcher(routes);

/** Matches and validates in one step. */
export async function getRoute(request: RouteRequest, options: RouteParseOptions = {}): Promise<RouteMatchResult> {
  const candidate = findRoute(request);
  if (!candidate) {
    const method = request.method.toUpperCase();
    return { success: false, error: { code: "notFound", message: `No route matched ${method} ${routeRequestPathname(request)}.` } };
  }
  return parseRoute(request, candidate, options);
}

/** Matches method and path only; nothing is validated, so a caller can authenticate first. */
export function findRoute(request: RouteRequest): RouteCandidate | undefined {
  return matchRoute(routeMethod(request.method), routeRequestPathname(request));
}

/** Validates a matched request's parts. `body` replaces the operation's body schema (a refined one, say). */
export async function parseRoute<Op extends GeneratedRouteOperation>(request: RouteRequest, candidate: RouteCandidate<Op>, options: RouteParseOptions = {}): Promise<RouteMatchResult<Op>> {
  const operation = candidate.operation;
  if (candidate.decodeFailed) {
    return {
      success: false,
      error: { code: "validation", message: "Path parameters could not be decoded.", operation, location: "params", issues: [] },
    };
  }
  const requestSchemas = operation.request as RouteRequestSchemas;
  const rawHeaders = routeHeaderValues(request.headers);
  const params = routeCoerceRecord(candidate.params, requestSchemas, "params");
  const whole = requestSchemas.serialization?.find(item => item.in === "querystring");
  let query: unknown = routeCoerceRecord(routeQueryValues(request), requestSchemas, "query");
  if (whole) {
    const raw = new URL(request.url ?? request.originalUrl ?? request.path ?? "/", "http://sdksmith.local").search.slice(1);
    if (!raw && request.query === undefined) query = undefined;
    else if (whole.contentType === "application/json") {
      try { query = raw ? JSON.parse(decodeURIComponent(raw)) : request.query; }
      catch { return { success: false, error: { code: "validation", operation, location: "query", message: "Invalid JSON query string.", issues: [] } }; }
    }
  }
  const headers = routeCoerceRecord(rawHeaders, requestSchemas, "headers");
  const cookies = routeCoerceRecord(routeCookieValues(request, rawHeaders), requestSchemas, "cookies");
  const parsedParams = validateRouteInput(operation, "params", requestSchemas.params, params);
  if (!parsedParams.success) return parsedParams;
  const parsedQuery = validateRouteInput(operation, "query", requestSchemas.query, query);
  if (!parsedQuery.success) return parsedQuery;
  const parsedHeaders = validateRouteInput(operation, "headers", requestSchemas.headers, headers);
  if (!parsedHeaders.success) return parsedHeaders;
  const parsedCookies = validateRouteInput(operation, "cookies", requestSchemas.cookies, cookies);
  if (!parsedCookies.success) return parsedCookies;
  const bodyResult = await routeBodyValue(request, operation, options.readBody !== false);
  if (!bodyResult.success) return bodyResult;
  const bodySchema = routeBodySchema(options.body ?? requestSchemas.body, headers, bodyResult.value);
  if (bodySchema === false) {
    return { success: false, error: { code: "body", message: `Content type ${String(headers["content-type"] ?? "(none)")} is not accepted.`, operation, cause: undefined } };
  }
  const parsedBody = validateRouteInput(operation, "body", bodySchema, bodyResult.value);
  if (!parsedBody.success) return parsedBody;
  return {
    success: true,
    operation,
    params: parsedParams.value,
    query: parsedQuery.value,
    headers: parsedHeaders.value,
    cookies: parsedCookies.value,
    body: parsedBody.value,
  };
}

// An operation with several request media types has a map of body schemas; the request's content type picks one.
// false: the content type is not one of them.
function routeBodySchema(schema: unknown, headers: Record<string, unknown>, body: unknown): z.ZodType | undefined | false {
  if (schema === undefined || schema instanceof z.ZodType) return schema;
  const schemas = schema as Record<string, z.ZodType>;
  const contentType = String(headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();
  const key = Object.keys(schemas).find((mediaType) => mediaType.toLowerCase() === contentType);
  if (key !== undefined) return schemas[key];
  if (body === undefined && contentType === "") return Object.values(schemas)[0];
  return false;
}

function buildRouteMatcher(items: readonly RouteOperation[]): RouteMatcher {
  const matcher: RouteMatcher = { exact: Object.create(null), dynamic: Object.create(null) };
  for (const operation of items) {
    const segments = routePathSegments(operation.path);
    const hasParams = segments.some((segment) => segment.startsWith("{") && segment.endsWith("}"));
    if (!hasParams) {
      matcher.exact[`${operation.method}:${operation.path}`] = operation;
      continue;
    }
    const methodBuckets = matcher.dynamic[operation.method] ??= Object.create(null);
    let node = methodBuckets[segments.length] ??= { literals: Object.create(null) };
    for (const segment of segments) {
      const isParam = segment.startsWith("{") && segment.endsWith("}");
      if (isParam) {
        const name = segment.slice(1, -1);
        node.param ??= { name, node: { literals: Object.create(null) } };
        node = node.param.node;
      } else {
        node = node.literals[segment] ??= { literals: Object.create(null) };
      }
    }
    node.operation ??= operation;
  }
  return matcher;
}

function matchRoute(method: string, pathname: string): RouteCandidate | undefined {
  const exact = routeMatcher.exact[`${method}:${pathname}`];
  if (exact) return { operation: exact, params: {}, decodeFailed: false };
  const segments = routePathSegments(pathname);
  const root = routeMatcher.dynamic[method]?.[segments.length];
  if (!root) return undefined;
  const params: Record<string, unknown> = {};
  let decodeFailed = false;
  const operation = matchRouteNode(root, segments, 0, params, () => { decodeFailed = true; });
  return operation ? { operation, params, decodeFailed } : undefined;
}

function matchRouteNode(node: RouteMatcherNode, segments: string[], index: number, params: Record<string, unknown>, onDecodeFailed: () => void): RouteOperation | undefined {
  if (index === segments.length) return node.operation;
  const segment = segments[index]!;
  const literal = node.literals[segment];
  if (literal) {
    const operation = matchRouteNode(literal, segments, index + 1, params, onDecodeFailed);
    if (operation) return operation;
  }
  if (!node.param) return undefined;
  const before = params[node.param.name];
  try {
    params[node.param.name] = decodeURIComponent(segment);
  } catch {
    params[node.param.name] = segment;
    onDecodeFailed();
  }
  const operation = matchRouteNode(node.param.node, segments, index + 1, params, onDecodeFailed);
  if (operation) return operation;
  if (before === undefined) delete params[node.param.name];
  else params[node.param.name] = before;
  return undefined;
}

function routeRequestPathname(request: RouteRequest): string {
  const value = request.path ?? request.originalUrl ?? request.url ?? "/";
  const url = new URL(value, "http://sdksmith.local");
  return url.pathname || "/";
}

function routePathSegments(pathname: string): string[] {
  return pathname.split("/").filter((segment) => segment.length > 0);
}

// These three return values as received: text, or whatever a framework already parsed. routeCoerceRecord types them.
function routeQueryValues(request: RouteRequest): Record<string, unknown> {
  if (request.query !== undefined) return routeRecord(request.query);
  const url = new URL(request.url ?? request.originalUrl ?? request.path ?? "/", "http://sdksmith.local");
  const values: Record<string, unknown> = {};
  url.searchParams.forEach((value, key) => {
    if (values[key] === undefined) values[key] = value;
    else values[key] = Array.isArray(values[key]) ? [...values[key], value] : [values[key], value];
  });
  return values;
}

function routeHeaderValues(headers: unknown): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  if (!headers) return values;
  const maybeHeaders = headers as { forEach?: (callback: (value: string, key: string) => void) => void; entries?: () => Iterable<[string, unknown]> };
  if (typeof maybeHeaders.forEach === "function") {
    maybeHeaders.forEach((value, key) => { values[key.toLowerCase()] = value; });
    return values;
  }
  const entries = typeof maybeHeaders.entries === "function" ? Array.from(maybeHeaders.entries()) : Object.entries(headers as Record<string, unknown>);
  for (const [key, value] of entries) values[key.toLowerCase()] = value;
  return values;
}

function routeCookieValues(request: RouteRequest, headers: Record<string, unknown>): Record<string, unknown> {
  if (request.cookies !== undefined) return routeRecord(request.cookies);
  const cookieHeader = headers.cookie;
  if (typeof cookieHeader !== "string") return {};
  const cookies: Record<string, unknown> = {};
  for (const part of cookieHeader.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) cookies[key] = value;
  }
  return cookies;
}

async function routeBodyValue<Op extends GeneratedRouteOperation>(request: RouteRequest, operation: Op, readBody: boolean): Promise<{ success: true; value: unknown } | RouteMatchFailure<Op>> {
  if (!readBody || (request.body === null && typeof request.json === "function")) return { success: true, value: undefined };
  if (typeof request.json === "function" && request.bodyUsed !== true) {
    try {
      return { success: true, value: await request.json() };
    } catch (cause) {
      return { success: false, error: { code: "body", message: "Request body could not be parsed.", operation, cause } };
    }
  }
  return { success: true, value: request.body };
}

function validateRouteInput<Op extends GeneratedRouteOperation>(operation: Op, location: "params" | "query" | "headers" | "cookies" | "body", schema: z.ZodType | undefined, value: unknown): { success: true; value: unknown } | RouteMatchFailure<Op> {
  if (!schema) return { success: true, value };
  const result = schema.safeParse(value);
  if (result.success) return { success: true, value: result.data };
  return { success: false, error: { code: "validation", message: `${location} validation failed.`, operation, location, issues: result.error.issues } };
}

function routeRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? { ...(value as Record<string, unknown>) } : {};
}

// Path, query, header and cookie values arrive as text, so each is read as the type its schema declares:
// "123" stays text for a string and becomes 123 for a number, and one value for an array is an array of one.
function routeCoerceRecord(values: Record<string, unknown>, schemas: RouteRequestSchemas, location: RouteValueLocation): Record<string, unknown> {
  const shape = routeSchemaShape(schemas[location]);
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    const kind = shape && Object.hasOwn(shape, key) ? routeValueKind(shape[key]) : "other";
    result[key] = routeCoerceValue(value, kind, routeListSeparator(schemas, location, key));
  }
  return result;
}

function routeSchemaShape(schema: unknown): Record<string, unknown> | undefined {
  const def = (schema as { def?: { type?: unknown; shape?: unknown } } | undefined)?.def;
  if (def?.type === "optional") return routeSchemaShape((schema as z.ZodOptional).unwrap());
  return def?.type === "object" && typeof def.shape === "object" && def.shape !== null ? (def.shape as Record<string, unknown>) : undefined;
}

// How one text value holds a list: path and header lists are comma-separated (style simple), and query and cookie
// lists repeat the name unless the parameter says explode: false.
function routeListSeparator(schemas: RouteRequestSchemas, location: RouteValueLocation, name: string): RegExp | undefined {
  if (location === "params") return /,/;
  if (location === "headers") return /\s*,\s*/;
  const where = location === "query" ? "query" : "cookie";
  const declared = schemas.serialization?.find((item) => item.in === where && item.name === name);
  return declared?.explode === false ? /,/ : undefined;
}

const routeValueKinds = new WeakMap<object, RouteValueKind>();

function routeValueKind(schema: unknown, depth = 0): RouteValueKind {
  if (typeof schema !== "object" || schema === null || depth > 16) return "other";
  const known = routeValueKinds.get(schema);
  if (known !== undefined) return known;
  const kind = routeValueKindOf((schema as { def?: Record<string, unknown> }).def, depth);
  routeValueKinds.set(schema, kind);
  return kind;
}

function routeValueKindOf(def: Record<string, unknown> | undefined, depth: number): RouteValueKind {
  switch (def?.type) {
    case "string":
    case "template_literal":
      return "string";
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    case "enum":
      return routeLiteralKind(Object.values((def.entries ?? {}) as Record<string, unknown>));
    case "literal":
      return routeLiteralKind((def.values ?? []) as unknown[]);
    case "array":
      return { array: routeValueKind(def.element, depth + 1) };
    case "optional":
    case "nullable":
    case "default":
    case "prefault":
    case "catch":
    case "readonly":
    case "nonoptional":
      return routeValueKind(def.innerType, depth + 1);
    case "pipe":
      return routeValueKind(def.in, depth + 1);
    case "lazy":
      return typeof def.getter === "function" ? routeValueKind((def.getter as () => unknown)(), depth + 1) : "other";
    case "union": {
      const options = ((def.options ?? []) as { def?: { type?: unknown } }[]).filter((option) => option?.def?.type !== "null");
      return routeSameKind(options.map((option) => routeValueKind(option, depth + 1)));
    }
    case "intersection":
      return routeSameKind([routeValueKind(def.left, depth + 1), routeValueKind(def.right, depth + 1)]);
    default:
      return "other";
  }
}

function routeLiteralKind(values: unknown[]): RouteValueKind {
  const types = new Set(values.filter((value) => value !== null).map((value) => typeof value));
  if (types.size !== 1) return "other";
  const [type] = types;
  return type === "string" || type === "number" || type === "boolean" ? type : "other";
}

// Alternatives that agree on a kind share it; ones that differ (a string or a number) are guessed from the text.
function routeSameKind(kinds: RouteValueKind[]): RouteValueKind {
  if (kinds.length === 0) return "other";
  const first = JSON.stringify(kinds[0]);
  return kinds.every((kind) => JSON.stringify(kind) === first) ? kinds[0]! : "other";
}

function routeCoerceValue(value: unknown, kind: RouteValueKind, separator: RegExp | undefined): unknown {
  if (typeof kind === "object") {
    const items = Array.isArray(value) ? value : typeof value === "string" && separator ? (value === "" ? [] : value.split(separator)) : [value];
    return items.map((item) => routeCoerceValue(item, kind.array, undefined));
  }
  // A repeated name where one value is expected stays a list, for validation to refuse.
  if (Array.isArray(value)) return value.map((item) => routeCoerceValue(item, kind, undefined));
  if (typeof value !== "string" || kind === "string") return value;
  if (kind === "number") return routeNumberPattern.test(value) ? Number(value) : value;
  if (kind === "boolean") return value === "true" ? true : value === "false" ? false : value;
  return coerceRouteScalar(value);
}

const routeNumberPattern = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;

// For a value whose schema names no single type: text that reads as a boolean or a number becomes one.
function coerceRouteScalar(value: unknown): unknown {
  if (typeof value !== "string") return value;
  if (value === "true") return true;
  if (value === "false") return false;
  if (routeNumberPattern.test(value)) return Number(value);
  return value;
}
