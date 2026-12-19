// AUTO-GENERATED FILE. DO NOT EDIT.

import * as z from "zod";

export const openApiMetadata = {
  info: {
    title: "Secured",
    version: "1.0.0",
  },
  openapi: "3.1.0",
} as const;

export const ErrorSchema = /* @__PURE__ */ (() => (z.object({
  message: z.string(),
})))();
export type Error = z.infer<typeof ErrorSchema>;

export const ItemSchema = /* @__PURE__ */ (() => (z.object({
  id: z.string(),
  name: z.string(),
})))();
export type Item = z.infer<typeof ItemSchema>;

export const ItemCreateSchema = /* @__PURE__ */ (() => (z.object({
  name: z.string().describe("Shown to customers."),
  quantity: z.int().gte(1).optional(),
})))();
export type ItemCreate = z.infer<typeof ItemCreateSchema>;

export const ErrorResponse = {
  description: "Error",
  content: {
    "application/json": ErrorSchema,
  },
};

export const bearerSecurity = /* @__PURE__ */ (() => (z.object({ headers: z.object({ authorization: z.string().regex(new RegExp("^Bearer .+$")) }) })))();

export const sessionSecurity = /* @__PURE__ */ (() => (z.object({ cookies: z.object({ sid: z.string() }) })))();

export const signatureSecurity = /* @__PURE__ */ (() => (z.object({ headers: z.object({ "x-signature": z.string() }) })))();

export const feedGetOperation = /* @__PURE__ */ (() => ({
  operationId: "feedGet",
  method: "get",
  path: "/feed",
  security: [
    {},
    {
      session: [],
    },
  ],
  request: {},
  responses: {
    "200": {
      description: "The feed",
      content: {
        "application/json": z.object({
          personal: z.boolean(),
        }),
      },
    },
  },
} as const))();
export type FeedGetRequest = typeof feedGetOperation.request;
export type FeedGetResponses = typeof feedGetOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type FeedGetInput = Record<string, never>;

export const healthOperation = /* @__PURE__ */ (() => ({
  operationId: "health",
  method: "get",
  path: "/health",
  request: {},
  responses: {
    "200": {
      description: "OK",
      content: {
        "application/json": z.object({
          ok: z.boolean(),
        }),
      },
    },
  },
} as const))();
export type HealthRequest = typeof healthOperation.request;
export type HealthResponses = typeof healthOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type HealthInput = Record<string, never>;

export const paymentHookOperation = /* @__PURE__ */ (() => ({
  operationId: "paymentHook",
  method: "post",
  path: "/hooks/payments",
  security: [
    {
      signature: [],
    },
  ],
  request: {
    body: z.object({
      event: z.string(),
    }),
  },
  responses: {
    "204": {
      description: "Received",
    },
  },
} as const))();
export type PaymentHookRequest = typeof paymentHookOperation.request;
export type PaymentHookResponses = typeof paymentHookOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type PaymentHookInput = NonNullable<z.output<typeof paymentHookOperation.request.body>>;

export const itemCreateOperation = {
  operationId: "itemCreate",
  method: "post",
  path: "/items",
  security: [
    {
      bearer: ["items.write"],
    },
    {
      bearer: ["items.admin"],
    },
  ],
  request: {
    body: ItemCreateSchema,
  },
  responses: {
    "201": {
      description: "Created",
      content: {
        "application/json": ItemSchema,
      },
    },
  },
} as const;
export type ItemCreateRequest = typeof itemCreateOperation.request;
export type ItemCreateResponses = typeof itemCreateOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type ItemCreateInput = NonNullable<z.output<typeof itemCreateOperation.request.body>>;

export const itemGetOperation = /* @__PURE__ */ (() => ({
  operationId: "itemGet",
  method: "get",
  path: "/items/{itemId}",
  security: [
    {
      bearer: ["items.read"],
    },
    {
      session: [],
    },
  ],
  request: {
    params: z.object({
      itemId: z.string().regex(new RegExp("^it_[a-z0-9]+$")),
    }),
  },
  responses: {
    "200": {
      description: "The item",
      content: {
        "application/json": ItemSchema,
      },
    },
    "default": ErrorResponse,
  },
} as const))();
export type ItemGetRequest = typeof itemGetOperation.request;
export type ItemGetResponses = typeof itemGetOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type ItemGetInput = z.output<typeof itemGetOperation.request.params>;

export const oauthTokenOperation = /* @__PURE__ */ (() => ({
  operationId: "oauthToken",
  method: "post",
  path: "/oauth/token",
  request: {},
  responses: {
    "200": {
      description: "Token",
      content: {
        "application/json": z.object({
          access_token: z.string(),
        }),
      },
    },
  },
} as const))();
export type OauthTokenRequest = typeof oauthTokenOperation.request;
export type OauthTokenResponses = typeof oauthTokenOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type OauthTokenInput = Record<string, never>;

export const thingGetOperation = /* @__PURE__ */ (() => ({
  operationId: "thingGet",
  method: "get",
  path: "/things/{id}",
  request: {
    params: z.object({
      id: z.string(),
    }),
    query: z.object({
      id: z.string().optional(),
    }),
  },
  responses: {
    "204": {
      description: "Seen",
    },
  },
} as const))();
export type ThingGetRequest = typeof thingGetOperation.request;
export type ThingGetResponses = typeof thingGetOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type ThingGetInput = { [K in keyof z.output<typeof thingGetOperation.request.params> as K extends "id" ? "path_id" : K]: z.output<typeof thingGetOperation.request.params>[K] } & { [K in keyof z.output<typeof thingGetOperation.request.query> as K extends "id" ? "query_id" : K]: z.output<typeof thingGetOperation.request.query>[K] };

export const routes = [feedGetOperation, healthOperation, paymentHookOperation, itemCreateOperation, itemGetOperation, oauthTokenOperation, thingGetOperation] as const;
type GeneratedRouteOperation = { method: string; path: string; request?: unknown };
export type RouteOperation = typeof routes[number] extends never ? GeneratedRouteOperation : typeof routes[number];
export type RouteMatchSuccess = { success: true; operation: RouteOperation; params: unknown; query: unknown; headers: unknown; cookies: unknown; body: unknown };
export type RouteMatchError =
  | { code: "notFound"; message: string }
  | { code: "validation"; message: string; operation: RouteOperation; location: "params" | "query" | "headers" | "cookies" | "body"; issues: z.core.$ZodIssue[] }
  | { code: "body"; message: string; operation: RouteOperation; cause: unknown };
export type RouteMatchFailure = { success: false; error: RouteMatchError };
export type RouteMatchResult = RouteMatchSuccess | RouteMatchFailure;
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
export type RouteCandidate = { operation: RouteOperation; params: Record<string, unknown>; decodeFailed: boolean };
export type RouteParseOptions = { readBody?: boolean; body?: z.ZodType };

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
  return matchRoute(request.method.toLowerCase(), routeRequestPathname(request));
}

/** Validates a matched request's parts. `body` replaces the operation's body schema (a refined one, say). */
export async function parseRoute(request: RouteRequest, candidate: RouteCandidate, options: RouteParseOptions = {}): Promise<RouteMatchResult> {
  const operation = candidate.operation;
  if (candidate.decodeFailed) {
    return {
      success: false,
      error: { code: "validation", message: "Path parameters could not be decoded.", operation, location: "params", issues: [] },
    };
  }
  const query = routeQueryValues(request);
  const headers = routeHeaderValues(request.headers);
  const cookies = routeCookieValues(request, headers);
  const requestSchemas = operation.request as Partial<Record<"params" | "query" | "headers" | "cookies", z.ZodType>> & { body?: unknown };
  const parsedParams = validateRouteInput(operation, "params", requestSchemas.params, candidate.params);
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

function routeQueryValues(request: RouteRequest): Record<string, unknown> {
  if (request.query !== undefined) return coerceRouteRecord(request.query);
  const url = new URL(request.url ?? request.originalUrl ?? request.path ?? "/", "http://sdksmith.local");
  const values: Record<string, unknown> = {};
  url.searchParams.forEach((value, key) => {
    const coerced = coerceRouteScalar(value);
    if (values[key] === undefined) values[key] = coerced;
    else values[key] = Array.isArray(values[key]) ? [...values[key], coerced] : [values[key], coerced];
  });
  return values;
}

function routeHeaderValues(headers: unknown): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  if (!headers) return values;
  const maybeHeaders = headers as { forEach?: (callback: (value: string, key: string) => void) => void; entries?: () => Iterable<[string, unknown]> };
  if (typeof maybeHeaders.forEach === "function") {
    maybeHeaders.forEach((value, key) => { values[key.toLowerCase()] = coerceRouteScalar(value); });
    return values;
  }
  const entries = typeof maybeHeaders.entries === "function" ? Array.from(maybeHeaders.entries()) : Object.entries(headers as Record<string, unknown>);
  for (const [key, value] of entries) values[key.toLowerCase()] = coerceRouteValue(value);
  return values;
}

function routeCookieValues(request: RouteRequest, headers: Record<string, unknown>): Record<string, unknown> {
  if (request.cookies !== undefined) return coerceRouteRecord(request.cookies);
  const cookieHeader = headers.cookie;
  if (typeof cookieHeader !== "string") return {};
  const cookies: Record<string, unknown> = {};
  for (const part of cookieHeader.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) cookies[key] = coerceRouteScalar(value);
  }
  return cookies;
}

async function routeBodyValue(request: RouteRequest, operation: RouteOperation, readBody: boolean): Promise<{ success: true; value: unknown } | RouteMatchFailure> {
  if (!readBody) return { success: true, value: undefined };
  if (typeof request.json === "function" && request.bodyUsed !== true) {
    try {
      return { success: true, value: await request.json() };
    } catch (cause) {
      return { success: false, error: { code: "body", message: "Request body could not be parsed.", operation, cause } };
    }
  }
  return { success: true, value: request.body };
}

function validateRouteInput(operation: RouteOperation, location: "params" | "query" | "headers" | "cookies" | "body", schema: z.ZodType | undefined, value: unknown): { success: true; value: unknown } | RouteMatchFailure {
  if (!schema) return { success: true, value };
  const result = schema.safeParse(value);
  if (result.success) return { success: true, value: result.data };
  return { success: false, error: { code: "validation", message: `${location} validation failed.`, operation, location, issues: result.error.issues } };
}

function coerceRouteRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) result[key] = coerceRouteValue(item);
  return result;
}

function coerceRouteValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => coerceRouteValue(item));
  return coerceRouteScalar(value);
}

function coerceRouteScalar(value: unknown): unknown {
  if (typeof value !== "string") return value;
  if (value === "true") return true;
  if (value === "false") return false;
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value)) return Number(value);
  return value;
}
