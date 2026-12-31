// AUTO-GENERATED FILE. DO NOT EDIT.

import * as z from "zod";
import { updatePetOperation, addPetOperation, findPetsByStatusOperation, findPetsByTagsOperation, getPetByIdOperation, updatePetWithFormOperation, deletePetOperation, uploadFileOperation, getInventoryOperation, placeOrderOperation, getOrderByIdOperation, deleteOrderOperation, createUserOperation, createUsersWithListInputOperation, loginUserOperation, logoutUserOperation, getUserByNameOperation, updateUserOperation, deleteUserOperation } from "./operations";
import { findRoute, parseRoute, type RouteRequest } from "./router";
export type ServerOperationShape = {
  operationId: string;
  method: string;
  path: string;
  security?: readonly Record<string, readonly string[]>[];
  request: Record<string, unknown>;
  responses: Record<string, unknown>;
};
export type ServerHeaders = Record<string, string>;
export type ServerResult = { status: number; headers: ServerHeaders; body: unknown };
export type ServerExample = {
  request: Record<string, unknown>;
  responses: Record<string, { body?: unknown; headers?: Record<string, unknown> }>;
};
const serverRequestParts = ["params", "query", "headers", "cookies", "body"] as const;
type ServerRequestPart = (typeof serverRequestParts)[number];
/** Validated, parsed request parts; only the parts the operation declares are present. */
export type ServerInput<Req> = { [K in keyof Req as K extends ServerRequestPart ? K : never]: Req[K] extends z.ZodType ? z.output<Req[K]> : unknown };
/**
 * What a test may pass to inject(): any subset of the request parts, in their pre-parse (input) shape. Headers and
 * cookies the operation doesn't declare may be given too, since that is where credentials go.
 */
export type ServerInjectInput<Req> = { [K in keyof Req as K extends ServerRequestPart ? K : never]?: Req[K] extends z.ZodType ? (K extends "body" ? z.input<Req[K]> : Partial<z.input<Req[K]>>) : unknown } & { headers?: Record<string, unknown>; cookies?: Record<string, unknown> };
/** The request before it is matched or parsed: what hooks and security verifiers see. */
export type ServerRequestInfo = {
  method: string;
  path: string;
  url: string;
  /** Every request header (lowercased), including ones the operation doesn't declare. */
  rawHeaders: Record<string, unknown>;
  /** The body as received, for signature checks; undefined when the request had none or it was pre-parsed. */
  rawBody?: string;
  /** The body's bytes as received, for a body that is not text (an email, an upload). */
  bodyBytes?: Uint8Array;
  /** The original request object handed to fetch()/handle(). */
  raw: unknown;
};
export type ServerRequest<Op extends ServerOperationShape> = ServerInput<Op["request"]> & ServerRequestInfo & { operation: Op };
type ServerStatusCode<K> = K extends `${infer N extends number}` ? N : number;
type ServerResponseBody<R> = R extends { content: infer C }
  ? C extends Record<string, unknown>
    ? keyof C extends never
      ? undefined
      : "application/json" extends keyof C
        ? C["application/json"] extends z.ZodType
          ? z.input<C["application/json"]>
          : unknown
        : unknown
    : undefined
  : undefined;
type ServerResponseHeaders<R> = (R extends { headers: infer H extends z.ZodType } ? Partial<z.input<H>> : {}) & Record<string, unknown>;
type ServerReplyEntry<R, S> = { status: S; headers?: ServerResponseHeaders<R> } & (undefined extends ServerResponseBody<R> ? { body?: ServerResponseBody<R> } : { body: ServerResponseBody<R> });
/** A response the operation declares: { status, body, headers? }, discriminated by status. */
export type ServerReply<Responses> = [keyof Responses] extends [never]
  ? { status: number; body?: unknown; headers?: Record<string, unknown> }
  : { [K in keyof Responses]: ServerReplyEntry<Responses[K], ServerStatusCode<K>> }[keyof Responses];
type ServerReplyFor<Reply, S> = Reply extends { status: infer T } ? (S extends T ? Reply : never) : never;
declare const serverReplyBrand: unique symbol;
export type ServerTaggedReply<Responses> = ServerReply<Responses> & { readonly [serverReplyBrand]: true };
/** Body of the operation's 2xx responses: what a plain handler returns to answer with the primary success status. */
export type ServerSuccessBody<Responses> = [keyof Responses] extends [never]
  ? unknown
  : { [K in keyof Responses as K extends `2${string}` ? K : never]: ServerResponseBody<Responses[K]> } extends infer M
    ? [keyof M] extends [never]
      ? unknown
      : M[keyof M]
    : never;
type ServerReplyFn<Responses> = <S extends ServerReply<Responses>["status"]>(
  status: S,
  ...rest: undefined extends ServerReplyFor<ServerReply<Responses>, S>["body"]
    ? [body?: ServerReplyFor<ServerReply<Responses>, S>["body"], headers?: ServerReplyFor<ServerReply<Responses>, S>["headers"]]
    : [body: ServerReplyFor<ServerReply<Responses>, S>["body"], headers?: ServerReplyFor<ServerReply<Responses>, S>["headers"]]
) => ServerTaggedReply<Responses>;
/**
 * `app` is what the `context` option returned. `principal` is whom the request was authenticated as, and `auth` has
 * the principal of each accepted security scheme, by name.
 */
export type ServerContext<Op extends ServerOperationShape, App = unknown, Auth = unknown, Principal = unknown> = ServerRequest<Op> & { reply: ServerReplyFn<Op["responses"]>; app: App; auth: Auth; principal: Principal };
type ServerAwaitable<T> = T | Promise<T>;
type ServerHandlerResult<Op extends ServerOperationShape> = ServerAwaitable<ServerSuccessBody<Op["responses"]> | ServerTaggedReply<Op["responses"]>>;
/** Plain handler: parsed input in, success body (or ctx.reply(...)) out. */
export type ServerHandler<Op extends ServerOperationShape> = (input: ServerInput<Op["request"]>, ctx: ServerContext<Op>) => ServerHandlerResult<Op>;
/** Raw handler: the full typed request in, an explicit { status, body, headers } reply out. */
export type ServerRawHandler<Op extends ServerOperationShape> = (request: ServerContext<Op>) => ServerAwaitable<ServerReply<Op["responses"]>>;
export type ServerRoute<Op extends ServerOperationShape> = {
  (handler: ServerHandler<Op>): void;
  raw(handler: ServerRawHandler<Op>): void;
};
export type ServerRouteMap<Ops extends Record<string, ServerOperationShape>> = { [K in keyof Ops]: ServerRoute<Ops[K]> };

/**
 * A security verifier's answer. accept(principal, grantedScopes): valid, and the requirement's scopes are checked next.
 * skip(): absent or not this scheme's, so the next requirement is tried. reject(status, body?): answer now, with no fallback to another scheme.
 */
export type ServerVerdict<P = unknown> =
  | { verdict: "accept"; principal: P; scopes: readonly string[] }
  | { verdict: "skip" }
  | { verdict: "reject"; status: number; body?: unknown; headers?: ServerHeaders };
export function accept<P>(principal: P, scopes: readonly string[] = []): ServerVerdict<P> {
  return { verdict: "accept", principal, scopes };
}
export function skip(): ServerVerdict<never> {
  return { verdict: "skip" };
}
export function reject(status = 401, body?: unknown, headers?: ServerHeaders): ServerVerdict<never> {
  return { verdict: "reject", status, body, headers };
}
export type ServerSecurityScheme =
  | { type: "http"; scheme: string }
  | { type: "apiKey"; in: "header" | "query" | "cookie"; name: string }
  | { type: "oauth2" | "openIdConnect" | "mutualTLS" };
export type ServerVerifierArgs<App> = {
  /** The scheme's credential, already extracted: the bearer token, the basic credentials, or the API key. */
  credential?: string;
  name: string;
  scheme: ServerSecurityScheme;
  /** The scopes this requirement asks of the scheme. */
  scopes: readonly string[];
  operation: ServerOperationShape;
  /** Path parameters as matched, before validation. */
  params: Record<string, unknown>;
  request: ServerRequestInfo;
  app: App;
};
export type ServerVerifier<App = unknown, P = unknown> = (args: ServerVerifierArgs<App>) => ServerAwaitable<ServerVerdict<P>>;
// The principal of a verifier typed without one (ServerSecurity<App>) is unknown: as any, it would hide every mistake.
type ServerPrincipal<V> = V extends (...args: never[]) => ServerAwaitable<infer R> ? (R extends { verdict: "accept"; principal: infer P } ? (0 extends 1 & P ? unknown : P) : never) : unknown;
type ServerRequirementAuth<R, V> = { [K in keyof R & string]: K extends keyof V ? ServerPrincipal<V[K]> : unknown };
/** The principals an operation's handler gets, one alternative of its `security` at a time; {} when it is public. */
export type ServerAuth<Op, V> = Op extends { security: readonly (infer R)[] } ? (R extends unknown ? ServerRequirementAuth<R, V> : never) : {};
// Undefined only when every scheme of the requirement may name nobody.
type ServerFirstNamed<A> = [{ [K in keyof A]: undefined extends A[K] ? never : K }[keyof A]] extends [never] ? A[keyof A] : Exclude<A[keyof A], undefined>;
/**
 * Whom an operation's handler is called for: the principal of the scheme that accepted the request, whichever it was,
 * and undefined for an anonymous request. Where one requirement combines schemes it is the first principal that is
 * not undefined, so a scheme that names nobody, such as a captcha, is passed over. `auth` has them all.
 */
export type ServerPrincipalOf<Op, V> = Op extends { security: readonly (infer R)[] }
  ? [R] extends [never]
    ? undefined
    : R extends unknown
      ? [keyof R] extends [never]
        ? undefined
        : ServerFirstNamed<ServerRequirementAuth<R, V>>
      : never
  : undefined;

export type ServerErrorCode = "notFound" | "validation" | "body" | "unauthorized" | "forbidden" | "notImplemented" | "internal" | "response";
export type ServerErrorBody = { code: ServerErrorCode; message: string; operationId?: string; location?: string; issues?: z.core.$ZodIssue[] };
export type ServerOptions = {
  /** Check replies against their response schema: "error" (or true) answers 500 on a mismatch, "report" calls onResponseIssues. Passing replies are served as parsed. */
  validateResponses?: boolean | "error" | "report";
  /** Answer unregistered operations with their example response instead of 501. */
  mock?: boolean;
};
/** What hooks get. `auth` and `principal` are there once the request is authenticated. */
export type ServerHookContext<App> = ServerRequestInfo & { app: App; operation?: ServerOperationShape; auth?: unknown; principal?: unknown };
export type ServerConfig<Ops extends Record<string, ServerOperationShape>, Inputs extends Record<keyof Ops, unknown>, App, V> = ServerOptions & {
  /**
   * Builds the per-request application context handlers get as ctx.app (a database handle, a logger...).
   * `bindings` is whatever the host passed to fetch()/handle() beside the request (a Worker's env and ctx).
   */
  context?: (request: ServerRequestInfo, bindings: unknown) => ServerAwaitable<App>;
  /**
   * A verifier per security scheme the API uses. Once given, every operation's `security` is enforced. Without it
   * or `handlers` nothing is, and a warning says so. `false` enforces nothing and warns of nothing, for when
   * something in front of the server authenticates.
   */
  security?: V | false;
  /** One handler per operation, getting the flat input. Every operation needs one (unless mock is set). */
  handlers?: ServerHandlerMap<Ops, Inputs, App, V>;
  /** Replace an operation's body schema, for rules the spec can't state (fields that depend on each other). */
  refine?: { [K in keyof Ops]?: (schema: ServerBodySchema<Ops[K]>) => z.ZodType<z.output<ServerBodySchema<Ops[K]>>> };
  /** The body of every error the server itself produces (404, 400, 401, 403, 500...). */
  formatError?: (error: ServerErrorBody & { status: number }, context: ServerHookContext<App>) => unknown;
  /**
   * Turn a thrown error into a response, whoever threw it: a handler, a hook, a verifier or the context factory
   * (context.app is then undefined). Defaults to a 500 with a generic body.
   */
  onError?: (error: unknown, context: ServerHookContext<App>) => ServerAwaitable<ServerResult | undefined>;
  /** Before matching (CORS preflight, maintenance mode): return a result to answer without going further. */
  onRequest?: (context: ServerHookContext<App>) => ServerAwaitable<ServerResult | undefined>;
  /** Once a route matched, before authentication (an operation switched off): return a result to answer now. */
  onMatch?: (context: ServerHookContext<App> & { operation: ServerOperationShape }) => ServerAwaitable<ServerResult | undefined>;
  /** After authentication and parsing, before the handler (input-dependent rate limits). */
  beforeHandler?: (input: unknown, context: ServerContext<ServerOperationShape, App, unknown>) => ServerAwaitable<ServerResult | undefined>;
  /** After every response, errors included: return a result to replace it (logging, extra headers). */
  onResponse?: (result: ServerResult, context: ServerHookContext<App>) => ServerAwaitable<ServerResult | undefined>;
  /** With validateResponses: "report", gets each reply that does not match its schema. */
  onResponseIssues?: (issues: z.core.$ZodIssue[], context: ServerHookContext<App>) => void;
};
type ServerBodySchema<Op extends ServerOperationShape> = Op["request"] extends { body: infer B extends z.ZodType } ? B : never;
export type ServerHandlerMap<Ops extends Record<string, ServerOperationShape>, Inputs extends Record<keyof Ops, unknown>, App, V> = {
  [K in keyof Ops]: (input: Inputs[K], ctx: ServerContext<Ops[K], App, ServerAuth<Ops[K], V>, ServerPrincipalOf<Ops[K], V>>) => ServerHandlerResult<Ops[K]>;
};
export type ServerSecurityMap<App, Schemes extends string> = { [K in Schemes]: ServerVerifier<App, any> };
export type Server<Ops extends Record<string, ServerOperationShape>> = {
  route: ServerRouteMap<Ops>;
  /** Fetch-API entry point (Bun.serve, Deno.serve, Workers, Hono, Node 18+ adapters). `bindings` goes to the context factory. */
  fetch(request: Request, bindings?: unknown): Promise<Response>;
  /** Framework-agnostic entry point (Express, Fastify, Koa...). Pass rawBody with a pre-parsed body so verifiers can check signatures. */
  handle(request: (RouteRequest & { rawBody?: string; bodyBytes?: Uint8Array }) | Request, bindings?: unknown): Promise<ServerResult>;
  /** Dispatch an operation's example request (optionally overridden) in-process; for tests. */
  inject<K extends keyof Ops>(name: K, overrides?: ServerInjectInput<Ops[K]["request"]>): Promise<ServerResult>;
};
type ServerRegistered = { kind: "parts" | "raw" | "flat"; handler: (...args: never[]) => unknown };
type ServerInputPlan = { params?: Record<string, string>; query?: Record<string, string>; body?: "nested" };
type ServerTables = {
  examples: Record<string, ServerExample>;
  schemes: Record<string, ServerSecurityScheme>;
  inputPlans: Record<string, ServerInputPlan>;
  bodyMediaTypes: Record<string, readonly string[]>;
};

const serverReplyTag = Symbol.for("sdksmith.server.reply");
// Resolves relative request URLs; only the path and query are read.
const serverBaseUrl = "http://sdksmith.local";
// Browsers send these cross-site without a preflight, so an operation receives them only if it declares them.
const serverSimpleContentTypes = new Set(["application/x-www-form-urlencoded", "multipart/form-data", "text/plain"]);

export function serverCreate<Ops extends Record<string, ServerOperationShape>, App>(
  operations: Ops,
  tables: ServerTables,
  options: ServerConfig<Ops, Record<keyof Ops, unknown>, App, Record<string, ServerVerifier<App>>> = {},
): Server<Ops> {
  const handlers = new Map<ServerOperationShape, ServerRegistered>();
  const names = new Map<ServerOperationShape, string>();
  const bodySchemas = new Map<ServerOperationShape, z.ZodType>();
  const route: Record<string, unknown> = {};
  const verifiers = (options.security || undefined) as Record<string, ServerVerifier<App> | undefined> | undefined;
  const enforceSecurity = options.security !== false && (verifiers !== undefined || options.handlers !== undefined);
  let isUnenforcedReported = enforceSecurity || options.security === false;
  const usedSchemes = new Set<string>();
  for (const [name, operation] of Object.entries(operations)) {
    names.set(operation, name);
    const add = (kind: "parts" | "raw") => (handler: ServerRegistered["handler"]) => {
      if (!isUnenforcedReported && serverRequiresAuth(operation)) {
        isUnenforcedReported = true;
        console.warn(`createServer: ${name} declares security, but nothing enforces it, for this or any other operation. Pass verifiers as the security option, or security: false if something in front of the server authenticates.`);
      }
      handlers.set(operation, { kind, handler });
    };
    const register = Object.assign(add("parts"), { raw: add("raw") });
    route[name] = register;
    for (const requirement of operation.security ?? []) for (const scheme of Object.keys(requirement)) usedSchemes.add(scheme);
    const handler = (options.handlers as Record<string, ServerRegistered["handler"] | undefined> | undefined)?.[name];
    if (handler) handlers.set(operation, { kind: "flat", handler });
    else if (options.handlers && !options.mock) throw new Error(`createServer: no handler for operation ${name}.`);
    const refine = (options.refine as Record<string, ((schema: z.ZodType) => z.ZodType) | undefined> | undefined)?.[name];
    const body = operation.request.body;
    if (refine && !(body instanceof z.ZodType)) {
      throw new Error(`createServer: refine for ${name} needs a single request body schema, and it has ${body === undefined ? "none" : "one per media type"}.`);
    }
    if (refine) bodySchemas.set(operation, refine(body as z.ZodType));
  }
  // Nothing is served unprotected by omission: once verifiers are given, every scheme in use needs one.
  if (enforceSecurity) {
    const missing = [...usedSchemes].filter((scheme) => typeof verifiers?.[scheme] !== "function");
    if (missing.length > 0) throw new Error(`createServer: no security verifier for ${missing.join(", ")}.`);
  }

  type Hooked = ServerHookContext<App>;

  function fail(context: Hooked, status: number, body: ServerErrorBody, headers: ServerHeaders = {}): ServerResult {
    return { status, headers, body: options.formatError ? options.formatError({ ...body, status }, context) : body };
  }

  // onError decides; an onError that throws, or declines, leaves the generic 500.
  async function errorResult(error: unknown, context: Hooked): Promise<ServerResult> {
    try {
      const handled = await options.onError?.(error, context);
      if (handled) return handled;
    } catch {
      // Answered below.
    }
    return fail(context, 500, { code: "internal", message: "Internal server error.", operationId: context.operation?.operationId });
  }

  async function handle(request: (RouteRequest & { rawBody?: string; bodyBytes?: Uint8Array }) | Request, bindings?: unknown): Promise<ServerResult> {
    let routeRequest: RouteRequest = request;
    let rawBody: string | undefined;
    let bodyBytes: Uint8Array | undefined;
    let unreadable = false;
    if (typeof Request !== "undefined" && request instanceof Request) {
      const body = await serverReadBody(request);
      rawBody = body.raw;
      bodyBytes = body.bytes;
      unreadable = !body.success;
      routeRequest = { method: request.method, url: request.url, headers: request.headers, body: body.success ? body.value : undefined };
    } else {
      rawBody = (request as { rawBody?: string }).rawBody;
      bodyBytes = (request as { bodyBytes?: Uint8Array }).bodyBytes;
    }
    const url = routeRequest.url ?? routeRequest.originalUrl ?? routeRequest.path ?? "/";
    const info: ServerRequestInfo = {
      method: routeRequest.method.toUpperCase(),
      path: new URL(url, serverBaseUrl).pathname,
      url,
      rawHeaders: serverHeaderRecord(routeRequest.headers),
      rawBody,
      bodyBytes,
      raw: request,
    };
    const hookContext: Hooked = { ...info, app: undefined as App };
    let result: ServerResult;
    try {
      hookContext.app = (options.context ? await options.context(info, bindings) : undefined) as App;
      result = unreadable
        ? ((await options.onRequest?.(hookContext)) ?? fail(hookContext, 400, { code: "body", message: "Request body could not be parsed." }))
        : await dispatch(routeRequest, info, hookContext.app, hookContext);
    } catch (error) {
      // A throwing context factory, hook or verifier; a handler's errors are caught in dispatch.
      result = await errorResult(error, hookContext);
    }
    return (await options.onResponse?.(result, hookContext)) ?? result;
  }

  async function dispatch(routeRequest: RouteRequest, info: ServerRequestInfo, app: App, hookContext: Hooked): Promise<ServerResult> {
    const earlyResult = await options.onRequest?.(hookContext);
    if (earlyResult) return earlyResult;
    const candidate = findRoute(routeRequest);
    if (!candidate) return fail(hookContext, 404, { code: "notFound", message: `No route matched ${info.method} ${info.path}.` });
    const operation = candidate.operation as unknown as ServerOperationShape;
    hookContext.operation = operation;
    const matchResult = await options.onMatch?.(hookContext as Hooked & { operation: ServerOperationShape });
    if (matchResult) return matchResult;
    const contentType = serverBaseContentType(info.rawHeaders["content-type"]);
    const hasBody = (info.rawBody ?? "") !== "" || routeRequest.body !== undefined;
    const declaredMediaTypes = tables.bodyMediaTypes[names.get(operation) ?? ""] ?? [];
    if (hasBody && serverSimpleContentTypes.has(contentType) && !declaredMediaTypes.includes(contentType)) {
      return fail(hookContext, 415, { code: "body", message: `Content type ${contentType} is not accepted.`, operationId: operation.operationId });
    }
    let auth: Record<string, unknown> = {};
    if (enforceSecurity) {
      const authenticated = await serverAuthenticate(operation, candidate.params, info, hookContext);
      if ("result" in authenticated) return authenticated.result;
      auth = authenticated.auth;
      hookContext.auth = auth;
      hookContext.principal = serverFirstPrincipal(auth);
    }
    const match = await parseRoute(routeRequest, candidate, { body: bodySchemas.get(operation) });
    if (!match.success) {
      const error = match.error;
      const operationId = operation.operationId;
      if (error.code === "validation") return fail(hookContext, 400, { code: "validation", message: error.message, operationId, location: error.location, issues: error.issues });
      return fail(hookContext, 400, { code: "body", message: error.message, operationId });
    }
    const registered = handlers.get(operation);
    if (!registered) {
      const example = options.mock ? tables.examples[names.get(operation) ?? ""] : undefined;
      if (example) return serverExampleResult(operation, example);
      return fail(hookContext, 501, { code: "notImplemented", message: `Operation ${operation.operationId} is not implemented.`, operationId: operation.operationId });
    }
    const parts: Record<string, unknown> = {};
    for (const part of serverRequestParts) {
      if (operation.request[part] !== undefined) parts[part] = match[part];
    }
    const ctx = {
      ...parts,
      ...info,
      operation,
      app,
      auth,
      principal: serverFirstPrincipal(auth),
      reply: (status: number, body?: unknown, headers?: Record<string, unknown>) => ({ [serverReplyTag]: true, status, body, headers }),
    };
    const input = registered.kind === "flat" ? serverFlatInput(match, tables.inputPlans[names.get(operation) ?? ""]) : parts;
    const beforeResult = await options.beforeHandler?.(input, ctx as unknown as ServerContext<ServerOperationShape, App, unknown>);
    if (beforeResult) return beforeResult;
    let reply: { status: number; body?: unknown; headers?: Record<string, unknown> };
    try {
      if (registered.kind === "raw") {
        reply = (await (registered.handler as (ctx: unknown) => unknown)(ctx)) as typeof reply;
      } else {
        const value = await (registered.handler as (input: unknown, ctx: unknown) => unknown)(input, ctx);
        reply = serverIsReply(value) ? value : { status: serverPrimaryStatus(operation), body: value };
      }
    } catch (error) {
      return errorResult(error, hookContext);
    }
    if (options.validateResponses) {
      const checked = serverValidateReply(operation, reply);
      if (checked.issues) {
        if (options.validateResponses === "report") options.onResponseIssues?.(checked.issues, hookContext);
        else return fail(hookContext, 500, { code: "response", message: `Response does not match the ${operation.operationId} schema.`, operationId: operation.operationId, issues: checked.issues });
      } else {
        reply = { ...reply, body: checked.body };
      }
    }
    return { status: reply.status, headers: serverStringHeaders(reply.headers), body: reply.body };
  }

  // Requirements are alternatives, tried in order; the schemes inside one must all accept.
  async function serverAuthenticate(operation: ServerOperationShape, params: Record<string, unknown>, request: ServerRequestInfo, hookContext: Hooked): Promise<{ auth: Record<string, unknown> } | { result: ServerResult }> {
    const requirements = operation.security ?? [];
    if (requirements.length === 0) return { auth: {} };
    // Verifiers see the requested scopes, so a verdict is reused only for the same scheme and scopes.
    const verdicts = new Map<string, Promise<ServerVerdict>>();
    const verdictFor = (name: string, scopes: readonly string[]): Promise<ServerVerdict> => {
      const key = JSON.stringify([name, scopes]);
      let verdict = verdicts.get(key);
      if (!verdict) {
        const scheme = tables.schemes[name] ?? { type: "mutualTLS" as const };
        const credential = serverCredential(scheme, request);
        verdict = Promise.resolve(verifiers![name]!({ credential, name, scheme, scopes, operation, params, request, app: hookContext.app }));
        verdicts.set(key, verdict);
      }
      return verdict;
    };
    let shortfall: { name: string; scopes: readonly string[]; missing: string[] } | undefined;
    // An empty alternative means anonymous access, so it applies only once every credential alternative skips.
    const ordered = [...requirements.filter((item) => Object.keys(item).length > 0), ...requirements.filter((item) => Object.keys(item).length === 0)];
    alternatives: for (const requirement of ordered) {
      const auth: Record<string, unknown> = {};
      for (const [name, scopes] of Object.entries(requirement)) {
        const verdict = await verdictFor(name, scopes);
        if (verdict.verdict === "skip") continue alternatives;
        if (verdict.verdict === "reject") {
          const body = verdict.body ?? (verdict.status === 403
            ? { code: "forbidden" as const, message: "Not allowed.", operationId: operation.operationId }
            : { code: "unauthorized" as const, message: "Authentication failed.", operationId: operation.operationId });
          // A verifier that rejects an absent credential, instead of skipping it, had no token to call invalid.
          const failure = serverCredential(tables.schemes[name], request) === undefined ? undefined : { name, error: "invalid_token" };
          const challenge = verdict.status === 401 ? serverChallenge(requirements, tables.schemes, failure) : {};
          const headers = { ...challenge, ...serverStringHeaders(verdict.headers) };
          const result = verdict.body === undefined ? fail(hookContext, verdict.status, body as ServerErrorBody, headers) : { status: verdict.status, headers, body };
          return { result };
        }
        const missing = scopes.filter((scope) => !verdict.scopes.includes(scope));
        if (missing.length > 0) {
          shortfall ??= { name, scopes, missing };
          continue alternatives;
        }
        auth[name] = verdict.principal;
      }
      return { auth };
    }
    if (shortfall) {
      const { name, scopes, missing } = shortfall;
      const isBearer = serverChallengeType(tables.schemes[name]) === "Bearer";
      const challenge = isBearer ? serverChallenge([{ [name]: scopes }], tables.schemes, { name, error: "insufficient_scope", scopes }) : {};
      return { result: fail(hookContext, 403, { code: "forbidden", message: `Missing scope ${missing.join(", ")}.`, operationId: operation.operationId }, challenge) };
    }
    return { result: fail(hookContext, 401, { code: "unauthorized", message: "Authentication required.", operationId: operation.operationId }, serverChallenge(requirements, tables.schemes)) };
  }

  async function fetchHandler(request: Request, bindings?: unknown): Promise<Response> {
    return serverToResponse(await handle(request, bindings));
  }

  async function inject(name: keyof Ops, overrides: Record<string, unknown> = {}): Promise<ServerResult> {
    const operation = operations[name] as ServerOperationShape;
    const example = tables.examples[name as string]?.request ?? {};
    const parts: Record<string, unknown> = {};
    for (const part of serverRequestParts.filter((name) => name !== "body")) {
      parts[part] = { ...(example[part] as object | undefined), ...(overrides[part] as object | undefined) };
    }
    const body = "body" in overrides ? overrides.body : example.body;
    const response = await fetchHandler(serverBuildRequest(operation, parts, body));
    const text = await response.text();
    let parsed: unknown = text.length > 0 ? text : undefined;
    if (text.length > 0 && (response.headers.get("content-type") ?? "").includes("json")) {
      try { parsed = JSON.parse(text); } catch { /* not JSON after all: keep the text */ }
    }
    const headers: ServerHeaders = {};
    response.headers.forEach((value, key) => { headers[key] = value; });
    return { status: response.status, headers, body: parsed };
  }

  return { route: route as ServerRouteMap<Ops>, fetch: fetchHandler, handle, inject: inject as Server<Ops>["inject"] };
}

// Body fields first, then query, then path parameters, so a body can't override the resource the path names.
function serverFlatInput(match: { params: unknown; query: unknown; body: unknown }, plan: ServerInputPlan | undefined): Record<string, unknown> {
  const input: Record<string, unknown> = {};
  const body = match.body;
  if (body !== undefined && body !== null && typeof body === "object" && !Array.isArray(body) && plan?.body !== "nested") Object.assign(input, body);
  else if (body !== undefined) input.body = body;
  for (const [key, value] of Object.entries((match.query ?? {}) as Record<string, unknown>)) input[plan?.query?.[key] ?? key] = value;
  for (const [key, value] of Object.entries((match.params ?? {}) as Record<string, unknown>)) input[plan?.params?.[key] ?? key] = value;
  return input;
}

// Schemes are checked in the order of their requirement, and so is `auth` filled.
function serverFirstPrincipal(auth: Record<string, unknown>): unknown {
  return Object.values(auth).find((principal) => principal !== undefined);
}

function serverRequiresAuth({ security = [] }: ServerOperationShape): boolean {
  return security.length > 0 && security.every((requirement) => Object.keys(requirement).length > 0);
}

function serverCredential(scheme: ServerSecurityScheme | undefined, request: ServerRequestInfo): string | undefined {
  const header = (name: string): string | undefined => {
    const value = request.rawHeaders[name.toLowerCase()];
    return Array.isArray(value) ? (typeof value[0] === "string" ? value[0] : undefined) : typeof value === "string" ? value : undefined;
  };
  if (!scheme) return undefined;
  if (scheme.type === "apiKey") {
    if (scheme.in === "header") return header(scheme.name);
    if (scheme.in === "query") return new URL(request.url, serverBaseUrl).searchParams.get(scheme.name) ?? undefined;
    for (const part of (header("cookie") ?? "").split(";")) {
      const index = part.indexOf("=");
      if (index > 0 && part.slice(0, index).trim() === scheme.name) {
        const value = part.slice(index + 1).trim();
        try { return decodeURIComponent(value); } catch { return value; }
      }
    }
    return undefined;
  }
  if (scheme.type === "mutualTLS") return undefined;
  const authorization = header("authorization");
  if (!authorization) return undefined;
  const prefix = scheme.type === "http" && scheme.scheme.toLowerCase() !== "bearer" ? scheme.scheme : "bearer";
  const match = new RegExp(`^${prefix}\\s+(.+)$`, "i").exec(authorization.trim());
  return match ? match[1] : undefined;
}

// The auth scheme (RFC 9110) that a WWW-Authenticate header names; API keys and mutual TLS have none.
function serverChallengeType(scheme: ServerSecurityScheme | undefined): string | undefined {
  if (scheme?.type === "http") return scheme.scheme.charAt(0).toUpperCase() + scheme.scheme.slice(1).toLowerCase();
  return scheme?.type === "oauth2" || scheme?.type === "openIdConnect" ? "Bearer" : undefined;
}

// The WWW-Authenticate header of a refusal: the HTTP auth schemes the operation accepts, and for a bearer token that
// was sent, what is wrong with it (RFC 6750).
function serverChallenge(requirements: readonly Record<string, readonly string[]>[], schemes: Record<string, ServerSecurityScheme>, failure?: { name: string; error: string; scopes?: readonly string[] }): ServerHeaders {
  const challenges = new Map<string, string>();
  for (const name of requirements.flatMap((requirement) => Object.keys(requirement))) {
    const type = serverChallengeType(schemes[name]);
    if (type === undefined) continue;
    let parameters = type === "Basic" ? ' realm="api"' : "";
    if (type === "Bearer" && failure?.name === name) {
      // Only what RFC 6749 allows in a scope can go in a header.
      const scopes = (failure.scopes ?? []).filter((scope) => /^[\x21\x23-\x5B\x5D-\x7E]+$/.test(scope));
      parameters = ` error="${failure.error}"${scopes.length > 0 ? `, scope="${scopes.join(" ")}"` : ""}`;
    }
    if (parameters || !challenges.has(type)) challenges.set(type, type + parameters);
  }
  return challenges.size > 0 ? { "www-authenticate": [...challenges.values()].join(", ") } : {};
}

function serverIsReply(value: unknown): value is { status: number; body?: unknown; headers?: Record<string, unknown> } {
  return typeof value === "object" && value !== null && (value as Record<symbol, unknown>)[serverReplyTag] === true;
}

// First declared 2xx status (exact codes sort ahead of 2XX); falls back to 200.
function serverPrimaryStatus(operation: ServerOperationShape): number {
  const keys = Object.keys(operation.responses);
  const exact = keys.find((key) => /^2\d\d$/.test(key));
  return exact ? Number(exact) : 200;
}

function serverMatchResponse(responses: Record<string, unknown>, status: number): Record<string, unknown> | undefined {
  const value = responses[String(status)] ?? responses[`${Math.floor(status / 100)}XX`] ?? responses.default;
  return value as Record<string, unknown> | undefined;
}

function serverValidateReply(operation: ServerOperationShape, reply: { status: number; body?: unknown; headers?: Record<string, unknown> }): { issues?: z.core.$ZodIssue[]; body: unknown } {
  const response = serverMatchResponse(operation.responses, reply.status);
  if (!response) {
    if (Object.keys(operation.responses).length === 0) return { body: reply.body };
    return { body: reply.body, issues: [{ code: "custom", message: `Status ${reply.status} is not declared.`, path: ["status"], input: reply.status } as z.core.$ZodIssue] };
  }
  const issues: z.core.$ZodIssue[] = [];
  let body = reply.body;
  const content = response.content as Record<string, z.ZodType> | undefined;
  const schema = content?.["application/json"];
  if (schema) {
    const result = schema.safeParse(reply.body);
    if (result.success) body = result.data;
    else issues.push(...result.error.issues.map((issue) => ({ ...issue, path: ["body", ...issue.path] })));
  }
  const headerSchema = response.headers as z.ZodType | undefined;
  if (headerSchema) {
    const lowered = Object.fromEntries(Object.entries(reply.headers ?? {}).map(([key, value]) => [key.toLowerCase(), value]));
    const result = headerSchema.safeParse(lowered);
    if (!result.success) issues.push(...result.error.issues.map((issue) => ({ ...issue, path: ["headers", ...issue.path] })));
  }
  return issues.length > 0 ? { issues, body } : { body };
}

function serverExampleResult(operation: ServerOperationShape, example: ServerExample): ServerResult {
  const keys = Object.keys(operation.responses);
  const key = keys.find((item) => /^2/.test(item)) ?? keys[0];
  const response = key !== undefined ? example.responses[key] : undefined;
  return { status: serverStatusForKey(key), headers: serverStringHeaders(response?.headers), body: response?.body };
}

// "201" is 201 and "4XX" is 400; "default" and a missing key answer 200.
function serverStatusForKey(key: string | undefined): number {
  if (key === undefined) return 200;
  if (/^\d{3}$/.test(key)) return Number(key);
  return /^\dXX$/.test(key) ? Number(key[0]) * 100 : 200;
}

function serverStringHeaders(headers: Record<string, unknown> | undefined): ServerHeaders {
  const result: ServerHeaders = {};
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (value !== undefined && value !== null) result[key.toLowerCase()] = String(value);
  }
  return result;
}

function serverBaseContentType(header: unknown): string {
  const value = Array.isArray(header) ? header[0] : header;
  return typeof value === "string" ? value.split(";")[0]!.trim().toLowerCase() : "";
}

function serverHeaderRecord(headers: unknown): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  if (!headers) return result;
  const headerList = headers as { forEach?: (callback: (value: string, key: string) => void) => void };
  if (typeof headerList.forEach === "function" && !Array.isArray(headers)) {
    headerList.forEach((value, key) => { result[key.toLowerCase()] = value; });
    return result;
  }
  for (const [key, value] of Object.entries(headers as Record<string, unknown>)) result[key.toLowerCase()] = value;
  return result;
}

// JSON and form bodies are parsed; anything else is passed on as text. `raw` keeps the text for signature checks,
// and `bytes` what was received, since text is a lossy reading of a body that is not text.
async function serverReadBody(request: Request): Promise<{ success: true; value: unknown; raw?: string; bytes?: Uint8Array } | { success: false; raw?: string; bytes?: Uint8Array }> {
  if (request.body === null || request.bodyUsed) return { success: true, value: undefined };
  const bytes = new Uint8Array(await request.arrayBuffer());
  const text = new TextDecoder().decode(bytes);
  if (text.length === 0) return { success: true, value: undefined, raw: text, bytes };
  const contentType = (request.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
  if (contentType === "application/x-www-form-urlencoded") {
    // No prototype, so fields named constructor or __proto__ are plain fields.
    const value: Record<string, unknown> = Object.create(null);
    new URLSearchParams(text).forEach((item, key) => {
      const existing = value[key];
      value[key] = existing === undefined ? item : Array.isArray(existing) ? [...existing, item] : [existing, item];
    });
    return { success: true, value, raw: text, bytes };
  }
  if (!/[/+]json$/.test(contentType)) return { success: true, value: text, raw: text, bytes };
  try {
    return { success: true, value: JSON.parse(text), raw: text, bytes };
  } catch {
    return { success: false, raw: text, bytes };
  }
}

export function serverToResponse(result: ServerResult): Response {
  const headers = new Headers(result.headers);
  const body = result.body;
  if (body === undefined || body === null || result.status === 204 || result.status === 304) {
    return new Response(null, { status: result.status, headers });
  }
  if (typeof body === "string" || body instanceof ArrayBuffer || ArrayBuffer.isView(body) || (typeof Blob !== "undefined" && body instanceof Blob) || (typeof ReadableStream !== "undefined" && body instanceof ReadableStream)) {
    return new Response(body as ConstructorParameters<typeof Response>[0], { status: result.status, headers });
  }
  if (!headers.has("content-type")) headers.set("content-type", "application/json");
  return new Response(JSON.stringify(body), { status: result.status, headers });
}

function serverBuildRequest(operation: ServerOperationShape, parts: Record<string, unknown>, body: unknown): Request {
  let path = operation.path;
  for (const [key, value] of Object.entries(parts.params as Record<string, unknown>)) {
    if (value !== undefined) path = path.replace(`{${key}}`, encodeURIComponent(String(value)));
  }
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(parts.query as Record<string, unknown>)) {
    if (value === undefined) continue;
    for (const item of Array.isArray(value) ? value : [value]) search.append(key, typeof item === "object" && item !== null ? JSON.stringify(item) : String(item));
  }
  const headers = new Headers();
  for (const [key, value] of Object.entries(parts.headers as Record<string, unknown>)) {
    if (value !== undefined) headers.set(key, String(value));
  }
  const cookies = Object.entries(parts.cookies as Record<string, unknown>).filter(([, value]) => value !== undefined);
  if (cookies.length > 0) headers.set("cookie", cookies.map(([key, value]) => `${key}=${String(value)}`).join("; "));
  const hasBody = body !== undefined;
  if (hasBody && !headers.has("content-type")) headers.set("content-type", "application/json");
  const jsonQuery = (operation.request.serialization as {in:string;contentType?:string}[] | undefined)?.some(item => item.in === "querystring" && item.contentType === "application/json");
  const query = jsonQuery ? encodeURIComponent(JSON.stringify(parts.query)) : search.toString();
  return new Request(`${serverBaseUrl}${path}${query ? `?${query}` : ""}`, {
    method: /^(get|put|post|delete|options|head|patch|trace|query)$/.test(operation.method) ? operation.method.toUpperCase() : operation.method,
    headers,
    body: hasBody ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined,
  });
}

export const serverOperations = {
  updatePet: updatePetOperation,
  addPet: addPetOperation,
  findPetsByStatus: findPetsByStatusOperation,
  findPetsByTags: findPetsByTagsOperation,
  getPetById: getPetByIdOperation,
  updatePetWithForm: updatePetWithFormOperation,
  deletePet: deletePetOperation,
  uploadFile: uploadFileOperation,
  getInventory: getInventoryOperation,
  placeOrder: placeOrderOperation,
  getOrderById: getOrderByIdOperation,
  deleteOrder: deleteOrderOperation,
  createUser: createUserOperation,
  createUsersWithListInput: createUsersWithListInputOperation,
  loginUser: loginUserOperation,
  logoutUser: logoutUserOperation,
  getUserByName: getUserByNameOperation,
  updateUser: updateUserOperation,
  deleteUser: deleteUserOperation,
};

/** Example requests/responses per operation (explicit OpenAPI examples, otherwise synthesized from the schema). */
export const serverExamples = {
  updatePet: {
    request: {
      body: {
        id: 10,
        name: "doggie",
        photoUrls: ["string"],
      },
    },
    responses: {
      "200": {
        body: {
          id: 10,
          name: "doggie",
          photoUrls: ["string"],
        },
      },
      "400": {},
      "404": {},
      "422": {},
      "default": {},
    },
  },
  addPet: {
    request: {
      body: {
        id: 10,
        name: "doggie",
        photoUrls: ["string"],
      },
    },
    responses: {
      "200": {
        body: {
          id: 10,
          name: "doggie",
          photoUrls: ["string"],
        },
      },
      "400": {},
      "422": {},
      "default": {},
    },
  },
  findPetsByStatus: {
    request: {
      query: {
        status: "available",
      },
    },
    responses: {
      "200": {
        body: [
          {
            id: 10,
            name: "doggie",
            photoUrls: ["string"],
          },
        ],
      },
      "400": {},
      "default": {},
    },
  },
  findPetsByTags: {
    request: {
      query: {
        tags: ["string"],
      },
    },
    responses: {
      "200": {
        body: [
          {
            id: 10,
            name: "doggie",
            photoUrls: ["string"],
          },
        ],
      },
      "400": {},
      "default": {},
    },
  },
  getPetById: {
    request: {
      params: {
        petId: 0,
      },
    },
    responses: {
      "200": {
        body: {
          id: 10,
          name: "doggie",
          photoUrls: ["string"],
        },
      },
      "400": {},
      "404": {},
      "default": {},
    },
  },
  updatePetWithForm: {
    request: {
      params: {
        petId: 0,
      },
    },
    responses: {
      "200": {
        body: {
          id: 10,
          name: "doggie",
          photoUrls: ["string"],
        },
      },
      "400": {},
      "default": {},
    },
  },
  deletePet: {
    request: {
      params: {
        petId: 0,
      },
    },
    responses: {
      "200": {},
      "400": {},
      "default": {},
    },
  },
  uploadFile: {
    request: {
      params: {
        petId: 0,
      },
    },
    responses: {
      "200": {
        body: {
          code: 0,
          message: "string",
          type: "string",
        },
      },
      "400": {},
      "404": {},
      "default": {},
    },
  },
  getInventory: {
    request: {},
    responses: {
      "200": {
        body: {},
      },
      "default": {},
    },
  },
  placeOrder: {
    request: {
      body: {
        complete: true,
        id: 10,
        petId: 198772,
        quantity: 7,
        shipDate: "2024-01-01T00:00:00Z",
        status: "approved",
      },
    },
    responses: {
      "200": {
        body: {
          complete: true,
          id: 10,
          petId: 198772,
          quantity: 7,
          shipDate: "2024-01-01T00:00:00Z",
          status: "approved",
        },
      },
      "400": {},
      "422": {},
      "default": {},
    },
  },
  getOrderById: {
    request: {
      params: {
        orderId: 0,
      },
    },
    responses: {
      "200": {
        body: {
          complete: true,
          id: 10,
          petId: 198772,
          quantity: 7,
          shipDate: "2024-01-01T00:00:00Z",
          status: "approved",
        },
      },
      "400": {},
      "404": {},
      "default": {},
    },
  },
  deleteOrder: {
    request: {
      params: {
        orderId: 0,
      },
    },
    responses: {
      "200": {},
      "400": {},
      "404": {},
      "default": {},
    },
  },
  createUser: {
    request: {
      body: {
        email: "john@email.com",
        firstName: "John",
        id: 10,
        lastName: "James",
        password: "12345",
        phone: "12345",
        userStatus: 1,
        username: "theUser",
      },
    },
    responses: {
      "200": {
        body: {
          email: "john@email.com",
          firstName: "John",
          id: 10,
          lastName: "James",
          password: "12345",
          phone: "12345",
          userStatus: 1,
          username: "theUser",
        },
      },
      "default": {},
    },
  },
  createUsersWithListInput: {
    request: {
      body: [
        {
          email: "john@email.com",
          firstName: "John",
          id: 10,
          lastName: "James",
          password: "12345",
          phone: "12345",
          userStatus: 1,
          username: "theUser",
        },
      ],
    },
    responses: {
      "200": {
        body: {
          email: "john@email.com",
          firstName: "John",
          id: 10,
          lastName: "James",
          password: "12345",
          phone: "12345",
          userStatus: 1,
          username: "theUser",
        },
      },
      "default": {},
    },
  },
  loginUser: {
    request: {},
    responses: {
      "200": {
        body: "string",
      },
      "400": {},
      "default": {},
    },
  },
  logoutUser: {
    request: {},
    responses: {
      "200": {},
      "default": {},
    },
  },
  getUserByName: {
    request: {
      params: {
        username: "string",
      },
    },
    responses: {
      "200": {
        body: {
          email: "john@email.com",
          firstName: "John",
          id: 10,
          lastName: "James",
          password: "12345",
          phone: "12345",
          userStatus: 1,
          username: "theUser",
        },
      },
      "400": {},
      "404": {},
      "default": {},
    },
  },
  updateUser: {
    request: {
      body: {
        email: "john@email.com",
        firstName: "John",
        id: 10,
        lastName: "James",
        password: "12345",
        phone: "12345",
        userStatus: 1,
        username: "theUser",
      },
      params: {
        username: "string",
      },
    },
    responses: {
      "200": {},
      "400": {},
      "404": {},
      "default": {},
    },
  },
  deleteUser: {
    request: {
      params: {
        username: "string",
      },
    },
    responses: {
      "200": {},
      "400": {},
      "404": {},
      "default": {},
    },
  },
};

/** Where each security scheme's credential is found. */
export const serverSecuritySchemes: Record<string, ServerSecurityScheme> = {
  api_key: {
    "in": "header",
    name: "api_key",
    type: "apiKey",
  },
  petstore_auth: {
    type: "oauth2",
  },
};

// Operations whose flat input renames a parameter or nests the body (the rest spread an object body).
const serverInputPlans: Record<string, ServerInputPlan> = {
  createUsersWithListInput: {
    body: "nested",
  },
  updateUser: {
    params: {
      username: "path_username",
    },
  },
};

// The request body media types each operation declares, lowercased.
const serverBodyMediaTypes: Record<string, readonly string[]> = {
  updatePet: ["application/json", "application/xml", "application/x-www-form-urlencoded"],
  addPet: ["application/json", "application/xml", "application/x-www-form-urlencoded"],
  uploadFile: ["application/octet-stream"],
  placeOrder: ["application/json", "application/xml", "application/x-www-form-urlencoded"],
  createUser: ["application/json", "application/xml", "application/x-www-form-urlencoded"],
  createUsersWithListInput: ["application/json"],
  updateUser: ["application/json", "application/xml", "application/x-www-form-urlencoded"],
};

/** Each operation's flat input: path parameters, query and body merged, as parsed. */
export type ServerInputs = {
  "updatePet": NonNullable<z.output<typeof updatePetOperation.request.body>>;
  "addPet": NonNullable<z.output<typeof addPetOperation.request.body>>;
  "findPetsByStatus": z.output<typeof findPetsByStatusOperation.request.query>;
  "findPetsByTags": z.output<typeof findPetsByTagsOperation.request.query>;
  "getPetById": z.output<typeof getPetByIdOperation.request.params>;
  "updatePetWithForm": z.output<typeof updatePetWithFormOperation.request.params> & z.output<typeof updatePetWithFormOperation.request.query>;
  "deletePet": z.output<typeof deletePetOperation.request.params>;
  "uploadFile": z.output<typeof uploadFileOperation.request.params> & z.output<typeof uploadFileOperation.request.query>;
  "getInventory": Record<string, never>;
  "placeOrder": Partial<NonNullable<z.output<typeof placeOrderOperation.request.body>>>;
  "getOrderById": z.output<typeof getOrderByIdOperation.request.params>;
  "deleteOrder": z.output<typeof deleteOrderOperation.request.params>;
  "createUser": Partial<NonNullable<z.output<typeof createUserOperation.request.body>>>;
  "createUsersWithListInput": { body?: NonNullable<z.output<typeof createUsersWithListInputOperation.request.body>> };
  "loginUser": z.output<typeof loginUserOperation.request.query>;
  "logoutUser": Record<string, never>;
  "getUserByName": z.output<typeof getUserByNameOperation.request.params>;
  "updateUser": { [K in keyof z.output<typeof updateUserOperation.request.params> as K extends "username" ? "path_username" : K]: z.output<typeof updateUserOperation.request.params>[K] } & Partial<NonNullable<z.output<typeof updateUserOperation.request.body>>>;
  "deleteUser": z.output<typeof deleteUserOperation.request.params>;
};
export type ServerSchemeName = "api_key" | "petstore_auth";
export type ServerSecurity<App = undefined> = ServerSecurityMap<App, ServerSchemeName>;
export type ServerHandlers<App = undefined, V = ServerSecurity<App>> = ServerHandlerMap<typeof serverOperations, ServerInputs, App, V>;
export type ServerRoutes = ServerRouteMap<typeof serverOperations>;

export function createServer<App = undefined, V extends ServerSecurity<App> = ServerSecurity<App>>(
  options: ServerConfig<typeof serverOperations, ServerInputs, App, V> = {},
): Server<typeof serverOperations> {
  const tables = {
    examples: serverExamples,
    schemes: serverSecuritySchemes,
    inputPlans: serverInputPlans,
    bodyMediaTypes: serverBodyMediaTypes,
  };
  return serverCreate(serverOperations, tables, options as never);
}
