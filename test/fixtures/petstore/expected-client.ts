// AUTO-GENERATED FILE. DO NOT EDIT.

import * as z from "zod";
import { updatePetOperation, addPetOperation, findPetsByStatusOperation, findPetsByTagsOperation, getPetByIdOperation, updatePetWithFormOperation, deletePetOperation, uploadFileOperation, getInventoryOperation, placeOrderOperation, getOrderByIdOperation, deleteOrderOperation, createUserOperation, createUsersWithListInputOperation, loginUserOperation, logoutUserOperation, getUserByNameOperation, updateUserOperation, deleteUserOperation } from "./operations";
export type ClientHeaders = Record<string, string>;
export type ClientTokenProvider = string | (() => string | Promise<string>);
/** Up to `attempts` more sends. The first waits `delay` milliseconds (500), and each later one twice as long, up to `maxDelay` (30000). */
export type ClientRetry = { attempts: number; delay?: number; maxDelay?: number };
export type ClientRequestContext = {
  operation: ClientOperationShape;
  input: Record<string, unknown>;
  url: string;
  /** Mutable: set or delete request headers here. */
  headers: Headers;
  init: RequestInit;
};
export type ClientResponseContext = ClientRequestContext & { response: Response; result: ClientResult<unknown> };
export type ClientConfig = {
  baseUrl: string;
  fetch?: typeof fetch;
  headers?: ClientHeaders;
  bearerToken?: ClientTokenProvider;
  credentials?: "include" | "omit" | "same-origin";
  /** Return the data on success and throw a ClientError otherwise, instead of returning a ClientResult. */
  throwOnError?: boolean;
  /**
   * Send a request again when it got a 429, 502, 503 or 504, or no response: a number of times, or a ClientRetry.
   * Only what is safe to send twice: GET, HEAD, OPTIONS, PUT, DELETE and QUERY, and operations that take an
   * Idempotency-Key header, which is then made up and sent with every attempt. A Retry-After is waited for; with
   * one longer than `maxDelay`, the response is returned as it is. The hooks run once, not for each attempt.
   */
  retry?: number | ClientRetry;
  /** Runs before every request, with the operation (its operationId, security...) and its headers. */
  onRequest?: (context: ClientRequestContext) => void | Promise<void>;
  /** Runs after every response, before the result is returned or thrown. */
  onResponse?: (context: ClientResponseContext) => void | Promise<void>;
};
export type ClientOptions = {
  headers?: ClientHeaders;
  signal?: AbortSignal;
  bearerToken?: ClientTokenProvider;
  /** For this call, instead of the config's `retry`; 0 sends once. */
  retry?: number | ClientRetry;
};
export type ClientResultSuccess<T> = { success: true; status: number; response: Response; data: T };
/** `error` is the body of a documented non-2xx response, when it matches its schema; `data` is the raw body. */
export type ClientResultFailure<E = unknown> = { success: false; status: number; response: Response; data: unknown; error?: E; issues?: z.core.$ZodIssue[] };
export type ClientResult<T, E = unknown> = ClientResultSuccess<T> | ClientResultFailure<E>;
export type ClientOperationInput<Req> = { [K in keyof Req]?: Req[K] extends z.ZodType ? z.input<Req[K]> : never };
type ClientContentBody<R> = R extends { content: infer Content }
  ? Content extends Record<string, unknown> ? (Content["application/json"] extends z.ZodType ? z.output<Content["application/json"]> : never) : never
  : never;
export type ClientResponseData<Responses> = Responses extends Record<string, unknown>
  ? { [K in keyof Responses as K extends `2${string}` ? K : never]: ClientContentBody<Responses[K]> } extends infer M
    ? M[keyof M]
    : never
  : unknown;
export type ClientErrorData<Responses> = Responses extends Record<string, unknown>
  ? { [K in keyof Responses as K extends `2${string}` ? never : K]: ClientContentBody<Responses[K]> } extends infer M
    ? M[keyof M]
    : never
  : unknown;
/** What a call resolves to: the data when throwOnError is true, a ClientResult when it is false or unset. */
export type ClientReturn<C, T, E> = C extends { throwOnError: true }
  ? T
  : "throwOnError" extends keyof C
    ? C extends { throwOnError?: false | undefined }
      ? ClientResult<T, E>
      : T | ClientResult<T, E>
    : ClientResult<T, E>;
export type ClientOperationShape = {
  operationId?: string;
  method: string;
  path: string;
  security?: readonly unknown[];
  /** Whether the operation takes an Idempotency-Key header. */
  idempotencyKey?: boolean;
  request: Record<string, unknown>;
  /** Response schemas; absent in a client generated without validation, which lists `statuses` instead. */
  responses?: Record<string, unknown>;
  statuses?: readonly string[];
};
type ClientSerialization = { in: string; name: string; style?: string; explode?: boolean; contentType?: string };

export class ClientError extends Error {
  readonly status: number;
  readonly operationId?: string;
  readonly response: Response;
  readonly data: unknown;
  readonly error: unknown;
  readonly issues?: z.core.$ZodIssue[];
  constructor(operation: ClientOperationShape, result: ClientResultFailure) {
    const name = operation.operationId ?? `${operation.method.toUpperCase()} ${operation.path}`;
    super(result.issues ? `${name}: the ${result.status} response does not match its schema.` : `${name} failed with HTTP ${result.status}.`);
    this.name = "ClientError";
    this.status = result.status;
    this.operationId = operation.operationId;
    this.response = result.response;
    this.data = result.data;
    this.error = result.error;
    this.issues = result.issues;
  }
}

export function clientBuildUrl(config: ClientConfig, operation: ClientOperationShape, input: Record<string, unknown>): string {
  let path = operation.path;
  const params = (input.params ?? {}) as Record<string, unknown>;
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    path = path.replace(`{${key}}`, encodeURIComponent(String(value)));
  }
  const base = config.baseUrl.endsWith("/") ? config.baseUrl.slice(0, -1) : config.baseUrl;
  const pathPart = path.startsWith("/") ? path : `/${path}`;
  const searchParams = new URLSearchParams();
  const query = (input.query ?? {}) as Record<string, unknown>;
  const serialization = (operation.request.serialization as ClientSerialization[] | undefined) ?? [];
  if (serialization.some(item => item.in === "querystring" && item.contentType === "application/json")) {
    return base + pathPart + (input.query === undefined ? "" : "?" + encodeURIComponent(JSON.stringify(input.query)));
  }
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    const meta = serialization.find((item) => item.in === "query" && item.name === key);
    clientAppendQueryParam(searchParams, key, value, meta);
  }
  const search = searchParams.toString();
  return `${base}${pathPart}${search ? `?${search}` : ""}`;
}

function clientAppendQueryParam(searchParams: URLSearchParams, key: string, value: unknown, meta: ClientSerialization | undefined): void {
  const explode = meta?.explode ?? true;
  if (Array.isArray(value)) {
    if (explode) {
      for (const item of value) searchParams.append(key, String(item));
    } else {
      searchParams.append(key, value.map((item) => String(item)).join(","));
    }
    return;
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    if (explode) {
      for (const [entryKey, entryValue] of entries) searchParams.append(entryKey, String(entryValue));
    } else {
      searchParams.append(key, entries.flatMap(([entryKey, entryValue]) => [entryKey, String(entryValue)]).join(","));
    }
    return;
  }
  searchParams.append(key, String(value));
}

function clientCookieHeader(input: Record<string, unknown>): string | undefined {
  const cookies = input.cookies as Record<string, unknown> | undefined;
  if (!cookies) return undefined;
  const entries = Object.entries(cookies).filter(([, value]) => value !== undefined);
  if (entries.length === 0) return undefined;
  return entries.map(([key, value]) => `${key}=${encodeURIComponent(String(value))}`).join("; ");
}

async function clientResolveToken(token: ClientTokenProvider | undefined): Promise<string | undefined> {
  if (token === undefined) return undefined;
  return typeof token === "function" ? await token() : token;
}

async function clientBuildHeaders(config: ClientConfig, operation: ClientOperationShape, input: Record<string, unknown>, options: ClientOptions | undefined, hasBody: boolean): Promise<Headers> {
  const headers = new Headers();
  for (const [key, value] of Object.entries(config.headers ?? {})) headers.set(key, value);
  const inputHeaders = (input.headers ?? {}) as Record<string, unknown>;
  for (const [key, value] of Object.entries(inputHeaders)) {
    if (value !== undefined) headers.set(key, String(value));
  }
  for (const [key, value] of Object.entries(options?.headers ?? {})) headers.set(key, value);
  if (hasBody && !headers.has("content-type")) headers.set("content-type", "application/json");
  const security = operation.security ?? [];
  if (security.length > 0) {
    const token = await clientResolveToken(options?.bearerToken ?? config.bearerToken);
    if (token) headers.set("authorization", `Bearer ${token}`);
  }
  const cookieHeader = clientCookieHeader(input);
  if (cookieHeader) headers.set("cookie", cookieHeader);
  return headers;
}

/** Response keys that can describe `status`, most specific first. */
function clientStatusKeys(status: number): string[] {
  return [String(status), `${Math.floor(status / 100)}XX`, "default"];
}

export function clientMatchResponse(responses: Record<string, unknown>, status: number): { key: string; schema: Record<string, unknown> } | undefined {
  const key = clientStatusKeys(status).find((candidate) => responses[candidate] !== undefined);
  return key === undefined ? undefined : { key, schema: responses[key] as Record<string, unknown> };
}

const clientRetryStatuses = [429, 502, 503, 504];

// No attempts for a request that is not safe to send twice.
function clientRetry(retry: number | ClientRetry | undefined, operation: ClientOperationShape): Required<ClientRetry> {
  const { attempts, delay = 500, maxDelay = 30_000 } = typeof retry === "object" ? retry : { attempts: retry ?? 0 };
  const repeatable = operation.idempotencyKey === true || /^(get|head|options|trace|put|delete|query)$/i.test(operation.method);
  return { attempts: repeatable ? attempts : 0, delay, maxDelay };
}

// Milliseconds to wait after attempt number `attempt`: what Retry-After says (seconds, or a date), else a growing delay.
function clientRetryDelay(retry: Required<ClientRetry>, attempt: number, response: Response | undefined): number {
  const after = response?.headers.get("retry-after")?.trim();
  if (after) {
    const wait = /^\d+$/.test(after) ? Number(after) * 1000 : Date.parse(after) - Date.now();
    if (!Number.isNaN(wait)) return Math.max(0, wait);
  }
  // Half of the delay is random, so that clients that failed together do not come back together.
  return Math.min(retry.maxDelay, retry.delay * 2 ** attempt) * (0.5 + Math.random() / 2);
}

function clientSleep(milliseconds: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", stop);
      resolve();
    }, milliseconds);
    if (signal?.aborted) stop();
    else signal?.addEventListener("abort", stop, { once: true });
  });
}

// Sends, and sends again while the answer is one that another attempt may change.
async function clientSend(send: () => Promise<Response>, retry: Required<ClientRetry>, signal: AbortSignal | undefined): Promise<Response> {
  for (let attempt = 0; ; attempt += 1) {
    const isLast = !(attempt < retry.attempts);
    let response: Response | undefined;
    try {
      response = await send();
    } catch (error) {
      if (isLast || signal?.aborted) throw error;
    }
    if (response && (isLast || !clientRetryStatuses.includes(response.status))) return response;
    const delay = clientRetryDelay(retry, attempt, response);
    // A response that asks for a longer wait than the caller allows is the answer.
    if (response && delay > retry.maxDelay) return response;
    await response?.body?.cancel();
    await clientSleep(delay, signal);
  }
}

// Only a 2xx response whose body passes its schema is a success; a documented error carries its parsed body as `error`.
function clientResult(operation: ClientOperationShape, response: Response, data: unknown): ClientResult<unknown> {
  const status = response.status;
  const isSuccessStatus = status >= 200 && status < 300;
  const success: ClientResultSuccess<unknown> = { success: true, status, response, data };
  const failure: ClientResultFailure = { success: false, status, response, data };
  if (!operation.responses) {
    if (isSuccessStatus) return success;
    const documented = clientStatusKeys(status).some((key) => operation.statuses?.includes(key));
    return documented ? { ...failure, error: data } : failure;
  }
  const match = clientMatchResponse(operation.responses, status);
  if (!match) return failure;
  const content = match.schema.content as Record<string, z.ZodType> | undefined;
  const schema = content?.["application/json"];
  if (!schema) return isSuccessStatus ? success : failure;
  const parsed = schema.safeParse(data);
  if (!parsed.success) return { ...failure, issues: parsed.error.issues };
  return isSuccessStatus ? { ...success, data: parsed.data } : { ...failure, error: parsed.data };
}

export async function clientRequest<Op extends ClientOperationShape, T = ClientResponseData<Op["responses"]>>(
  config: ClientConfig,
  operation: Op,
  input: ClientOperationInput<Op["request"]> = {},
  options?: ClientOptions,
): Promise<ClientResult<T, ClientErrorData<Op["responses"]>>> {
  const rawInput = input as Record<string, unknown>;
  const url = clientBuildUrl(config, operation, rawInput);
  const hasBody = rawInput.body !== undefined;
  const headers = await clientBuildHeaders(config, operation, rawInput, options, hasBody);
  const retry = clientRetry(options?.retry ?? config.retry, operation);
  // One key for every attempt, so that the server can tell a repeat from a new request.
  if (retry.attempts > 0 && operation.idempotencyKey && !headers.has("idempotency-key")) headers.set("idempotency-key", crypto.randomUUID());
  const init: RequestInit = {
    method: /^(get|put|post|delete|options|head|patch|trace|query)$/.test(operation.method) ? operation.method.toUpperCase() : operation.method,
    body: hasBody ? JSON.stringify(rawInput.body) : undefined,
    signal: options?.signal,
  };
  if (config.credentials) init.credentials = config.credentials;
  const context: ClientRequestContext = { operation, input: rawInput, url, headers, init };
  await config.onRequest?.(context);
  const headerRecord: Record<string, string> = {};
  context.headers.forEach((value, key) => { headerRecord[key] = value; });
  const fetchImpl = config.fetch ?? fetch;
  const response = await clientSend(() => fetchImpl(context.url, { ...context.init, headers: headerRecord }), retry, context.init.signal ?? undefined);
  const contentType = response.headers.get("content-type") ?? "";
  let data: unknown;
  try {
    data = /[/+]json\b/i.test(contentType) ? await response.json() : await response.text();
  } catch {
    // An unreadable body (bad JSON, aborted stream) is reported as an undefined body, not thrown.
    data = undefined;
  }
  const result = clientResult(operation, response, data);
  await config.onResponse?.({ ...context, response, result });
  return result as ClientResult<T, ClientErrorData<Op["responses"]>>;
}

/** clientRequest, then throwOnError: the data, or a thrown ClientError. */
export async function clientCall<Op extends ClientOperationShape>(config: ClientConfig, operation: Op, input: Record<string, unknown>, options?: ClientOptions): Promise<unknown> {
  const result = await clientRequest(config, operation, input as ClientOperationInput<Op["request"]>, options);
  if (!config.throwOnError) return result;
  if (result.success) return result.data;
  throw new ClientError(operation, result);
}

export async function updatePet<const C extends ClientConfig>(config: C, input: ClientOperationInput<typeof updatePetOperation["request"]> = {}, options?: ClientOptions): Promise<ClientReturn<C, ClientResponseData<typeof updatePetOperation["responses"]>, ClientErrorData<typeof updatePetOperation["responses"]>>> {
  return clientCall(config, updatePetOperation, input, options) as Promise<ClientReturn<C, ClientResponseData<typeof updatePetOperation["responses"]>, ClientErrorData<typeof updatePetOperation["responses"]>>>;
}

export async function addPet<const C extends ClientConfig>(config: C, input: ClientOperationInput<typeof addPetOperation["request"]> = {}, options?: ClientOptions): Promise<ClientReturn<C, ClientResponseData<typeof addPetOperation["responses"]>, ClientErrorData<typeof addPetOperation["responses"]>>> {
  return clientCall(config, addPetOperation, input, options) as Promise<ClientReturn<C, ClientResponseData<typeof addPetOperation["responses"]>, ClientErrorData<typeof addPetOperation["responses"]>>>;
}

export async function findPetsByStatus<const C extends ClientConfig>(config: C, input: ClientOperationInput<typeof findPetsByStatusOperation["request"]> = {}, options?: ClientOptions): Promise<ClientReturn<C, ClientResponseData<typeof findPetsByStatusOperation["responses"]>, ClientErrorData<typeof findPetsByStatusOperation["responses"]>>> {
  return clientCall(config, findPetsByStatusOperation, input, options) as Promise<ClientReturn<C, ClientResponseData<typeof findPetsByStatusOperation["responses"]>, ClientErrorData<typeof findPetsByStatusOperation["responses"]>>>;
}

export async function findPetsByTags<const C extends ClientConfig>(config: C, input: ClientOperationInput<typeof findPetsByTagsOperation["request"]> = {}, options?: ClientOptions): Promise<ClientReturn<C, ClientResponseData<typeof findPetsByTagsOperation["responses"]>, ClientErrorData<typeof findPetsByTagsOperation["responses"]>>> {
  return clientCall(config, findPetsByTagsOperation, input, options) as Promise<ClientReturn<C, ClientResponseData<typeof findPetsByTagsOperation["responses"]>, ClientErrorData<typeof findPetsByTagsOperation["responses"]>>>;
}

export async function getPetById<const C extends ClientConfig>(config: C, input: ClientOperationInput<typeof getPetByIdOperation["request"]> = {}, options?: ClientOptions): Promise<ClientReturn<C, ClientResponseData<typeof getPetByIdOperation["responses"]>, ClientErrorData<typeof getPetByIdOperation["responses"]>>> {
  return clientCall(config, getPetByIdOperation, input, options) as Promise<ClientReturn<C, ClientResponseData<typeof getPetByIdOperation["responses"]>, ClientErrorData<typeof getPetByIdOperation["responses"]>>>;
}

export async function updatePetWithForm<const C extends ClientConfig>(config: C, input: ClientOperationInput<typeof updatePetWithFormOperation["request"]> = {}, options?: ClientOptions): Promise<ClientReturn<C, ClientResponseData<typeof updatePetWithFormOperation["responses"]>, ClientErrorData<typeof updatePetWithFormOperation["responses"]>>> {
  return clientCall(config, updatePetWithFormOperation, input, options) as Promise<ClientReturn<C, ClientResponseData<typeof updatePetWithFormOperation["responses"]>, ClientErrorData<typeof updatePetWithFormOperation["responses"]>>>;
}

export async function deletePet<const C extends ClientConfig>(config: C, input: ClientOperationInput<typeof deletePetOperation["request"]> = {}, options?: ClientOptions): Promise<ClientReturn<C, ClientResponseData<typeof deletePetOperation["responses"]>, ClientErrorData<typeof deletePetOperation["responses"]>>> {
  return clientCall(config, deletePetOperation, input, options) as Promise<ClientReturn<C, ClientResponseData<typeof deletePetOperation["responses"]>, ClientErrorData<typeof deletePetOperation["responses"]>>>;
}

export async function uploadFile<const C extends ClientConfig>(config: C, input: ClientOperationInput<typeof uploadFileOperation["request"]> = {}, options?: ClientOptions): Promise<ClientReturn<C, ClientResponseData<typeof uploadFileOperation["responses"]>, ClientErrorData<typeof uploadFileOperation["responses"]>>> {
  return clientCall(config, uploadFileOperation, input, options) as Promise<ClientReturn<C, ClientResponseData<typeof uploadFileOperation["responses"]>, ClientErrorData<typeof uploadFileOperation["responses"]>>>;
}

export async function getInventory<const C extends ClientConfig>(config: C, input: ClientOperationInput<typeof getInventoryOperation["request"]> = {}, options?: ClientOptions): Promise<ClientReturn<C, ClientResponseData<typeof getInventoryOperation["responses"]>, ClientErrorData<typeof getInventoryOperation["responses"]>>> {
  return clientCall(config, getInventoryOperation, input, options) as Promise<ClientReturn<C, ClientResponseData<typeof getInventoryOperation["responses"]>, ClientErrorData<typeof getInventoryOperation["responses"]>>>;
}

export async function placeOrder<const C extends ClientConfig>(config: C, input: ClientOperationInput<typeof placeOrderOperation["request"]> = {}, options?: ClientOptions): Promise<ClientReturn<C, ClientResponseData<typeof placeOrderOperation["responses"]>, ClientErrorData<typeof placeOrderOperation["responses"]>>> {
  return clientCall(config, placeOrderOperation, input, options) as Promise<ClientReturn<C, ClientResponseData<typeof placeOrderOperation["responses"]>, ClientErrorData<typeof placeOrderOperation["responses"]>>>;
}

export async function getOrderById<const C extends ClientConfig>(config: C, input: ClientOperationInput<typeof getOrderByIdOperation["request"]> = {}, options?: ClientOptions): Promise<ClientReturn<C, ClientResponseData<typeof getOrderByIdOperation["responses"]>, ClientErrorData<typeof getOrderByIdOperation["responses"]>>> {
  return clientCall(config, getOrderByIdOperation, input, options) as Promise<ClientReturn<C, ClientResponseData<typeof getOrderByIdOperation["responses"]>, ClientErrorData<typeof getOrderByIdOperation["responses"]>>>;
}

export async function deleteOrder<const C extends ClientConfig>(config: C, input: ClientOperationInput<typeof deleteOrderOperation["request"]> = {}, options?: ClientOptions): Promise<ClientReturn<C, ClientResponseData<typeof deleteOrderOperation["responses"]>, ClientErrorData<typeof deleteOrderOperation["responses"]>>> {
  return clientCall(config, deleteOrderOperation, input, options) as Promise<ClientReturn<C, ClientResponseData<typeof deleteOrderOperation["responses"]>, ClientErrorData<typeof deleteOrderOperation["responses"]>>>;
}

export async function createUser<const C extends ClientConfig>(config: C, input: ClientOperationInput<typeof createUserOperation["request"]> = {}, options?: ClientOptions): Promise<ClientReturn<C, ClientResponseData<typeof createUserOperation["responses"]>, ClientErrorData<typeof createUserOperation["responses"]>>> {
  return clientCall(config, createUserOperation, input, options) as Promise<ClientReturn<C, ClientResponseData<typeof createUserOperation["responses"]>, ClientErrorData<typeof createUserOperation["responses"]>>>;
}

export async function createUsersWithListInput<const C extends ClientConfig>(config: C, input: ClientOperationInput<typeof createUsersWithListInputOperation["request"]> = {}, options?: ClientOptions): Promise<ClientReturn<C, ClientResponseData<typeof createUsersWithListInputOperation["responses"]>, ClientErrorData<typeof createUsersWithListInputOperation["responses"]>>> {
  return clientCall(config, createUsersWithListInputOperation, input, options) as Promise<ClientReturn<C, ClientResponseData<typeof createUsersWithListInputOperation["responses"]>, ClientErrorData<typeof createUsersWithListInputOperation["responses"]>>>;
}

export async function loginUser<const C extends ClientConfig>(config: C, input: ClientOperationInput<typeof loginUserOperation["request"]> = {}, options?: ClientOptions): Promise<ClientReturn<C, ClientResponseData<typeof loginUserOperation["responses"]>, ClientErrorData<typeof loginUserOperation["responses"]>>> {
  return clientCall(config, loginUserOperation, input, options) as Promise<ClientReturn<C, ClientResponseData<typeof loginUserOperation["responses"]>, ClientErrorData<typeof loginUserOperation["responses"]>>>;
}

export async function logoutUser<const C extends ClientConfig>(config: C, input: ClientOperationInput<typeof logoutUserOperation["request"]> = {}, options?: ClientOptions): Promise<ClientReturn<C, ClientResponseData<typeof logoutUserOperation["responses"]>, ClientErrorData<typeof logoutUserOperation["responses"]>>> {
  return clientCall(config, logoutUserOperation, input, options) as Promise<ClientReturn<C, ClientResponseData<typeof logoutUserOperation["responses"]>, ClientErrorData<typeof logoutUserOperation["responses"]>>>;
}

export async function getUserByName<const C extends ClientConfig>(config: C, input: ClientOperationInput<typeof getUserByNameOperation["request"]> = {}, options?: ClientOptions): Promise<ClientReturn<C, ClientResponseData<typeof getUserByNameOperation["responses"]>, ClientErrorData<typeof getUserByNameOperation["responses"]>>> {
  return clientCall(config, getUserByNameOperation, input, options) as Promise<ClientReturn<C, ClientResponseData<typeof getUserByNameOperation["responses"]>, ClientErrorData<typeof getUserByNameOperation["responses"]>>>;
}

export async function updateUser<const C extends ClientConfig>(config: C, input: ClientOperationInput<typeof updateUserOperation["request"]> = {}, options?: ClientOptions): Promise<ClientReturn<C, ClientResponseData<typeof updateUserOperation["responses"]>, ClientErrorData<typeof updateUserOperation["responses"]>>> {
  return clientCall(config, updateUserOperation, input, options) as Promise<ClientReturn<C, ClientResponseData<typeof updateUserOperation["responses"]>, ClientErrorData<typeof updateUserOperation["responses"]>>>;
}

export async function deleteUser<const C extends ClientConfig>(config: C, input: ClientOperationInput<typeof deleteUserOperation["request"]> = {}, options?: ClientOptions): Promise<ClientReturn<C, ClientResponseData<typeof deleteUserOperation["responses"]>, ClientErrorData<typeof deleteUserOperation["responses"]>>> {
  return clientCall(config, deleteUserOperation, input, options) as Promise<ClientReturn<C, ClientResponseData<typeof deleteUserOperation["responses"]>, ClientErrorData<typeof deleteUserOperation["responses"]>>>;
}

export function createClient<const C extends ClientConfig>(config: C) {
  return {
    updatePet: (input?: ClientOperationInput<typeof updatePetOperation["request"]>, options?: ClientOptions) => updatePet(config, input, options),
    addPet: (input?: ClientOperationInput<typeof addPetOperation["request"]>, options?: ClientOptions) => addPet(config, input, options),
    findPetsByStatus: (input?: ClientOperationInput<typeof findPetsByStatusOperation["request"]>, options?: ClientOptions) => findPetsByStatus(config, input, options),
    findPetsByTags: (input?: ClientOperationInput<typeof findPetsByTagsOperation["request"]>, options?: ClientOptions) => findPetsByTags(config, input, options),
    getPetById: (input?: ClientOperationInput<typeof getPetByIdOperation["request"]>, options?: ClientOptions) => getPetById(config, input, options),
    updatePetWithForm: (input?: ClientOperationInput<typeof updatePetWithFormOperation["request"]>, options?: ClientOptions) => updatePetWithForm(config, input, options),
    deletePet: (input?: ClientOperationInput<typeof deletePetOperation["request"]>, options?: ClientOptions) => deletePet(config, input, options),
    uploadFile: (input?: ClientOperationInput<typeof uploadFileOperation["request"]>, options?: ClientOptions) => uploadFile(config, input, options),
    getInventory: (input?: ClientOperationInput<typeof getInventoryOperation["request"]>, options?: ClientOptions) => getInventory(config, input, options),
    placeOrder: (input?: ClientOperationInput<typeof placeOrderOperation["request"]>, options?: ClientOptions) => placeOrder(config, input, options),
    getOrderById: (input?: ClientOperationInput<typeof getOrderByIdOperation["request"]>, options?: ClientOptions) => getOrderById(config, input, options),
    deleteOrder: (input?: ClientOperationInput<typeof deleteOrderOperation["request"]>, options?: ClientOptions) => deleteOrder(config, input, options),
    createUser: (input?: ClientOperationInput<typeof createUserOperation["request"]>, options?: ClientOptions) => createUser(config, input, options),
    createUsersWithListInput: (input?: ClientOperationInput<typeof createUsersWithListInputOperation["request"]>, options?: ClientOptions) => createUsersWithListInput(config, input, options),
    loginUser: (input?: ClientOperationInput<typeof loginUserOperation["request"]>, options?: ClientOptions) => loginUser(config, input, options),
    logoutUser: (input?: ClientOperationInput<typeof logoutUserOperation["request"]>, options?: ClientOptions) => logoutUser(config, input, options),
    getUserByName: (input?: ClientOperationInput<typeof getUserByNameOperation["request"]>, options?: ClientOptions) => getUserByName(config, input, options),
    updateUser: (input?: ClientOperationInput<typeof updateUserOperation["request"]>, options?: ClientOptions) => updateUser(config, input, options),
    deleteUser: (input?: ClientOperationInput<typeof deleteUserOperation["request"]>, options?: ClientOptions) => deleteUser(config, input, options),
  };
}
