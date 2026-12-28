// AUTO-GENERATED FILE. DO NOT EDIT.

import * as z from "zod";
import { updatePetOperation, addPetOperation, findPetsByStatusOperation, findPetsByTagsOperation, getPetByIdOperation, updatePetWithFormOperation, deletePetOperation, getInventoryOperation, placeOrderOperation, getOrderByIdOperation, deleteOrderOperation, createUserOperation, createUsersWithListInputOperation, loginUserOperation, logoutUserOperation, getUserByNameOperation, updateUserOperation, deleteUserOperation } from "./operations";
import { clientRequest, type ClientConfig, type ClientOperationInput, type ClientOperationShape } from "./client";
export type McpToolAnnotations = { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean };
export type McpToolDefinition = {
  operation: ClientOperationShape & { responses: Record<string, unknown> };
  title?: string;
  description: string;
  annotations: McpToolAnnotations;
  /** Request body media type, when it isn't application/json (e.g. application/merge-patch+json). */
  contentType?: string;
  /** The optional body has no JSON media type, so the tool leaves it out. */
  omitBody?: boolean;
  /** The named servers the tool is on, and only those (x-mcp `servers`); without it, every server. */
  servers?: readonly string[];
};
export type McpListedTool = {
  name: string;
  title?: string;
  description: string;
  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  annotations: McpToolAnnotations;
};
/** MCP `Implementation`: who the server is, sent in every result's `_meta`. */
export type McpImplementation = { name: string; version: string; title?: string; description?: string; icons?: { src: string }[] };
export type McpServerConfig<Name extends string = string> = Omit<ClientConfig, "baseUrl"> & {
  /** Upstream API base URL; defaults to the document's first absolute server URL. */
  baseUrl?: string;
  /** Expose only these operations (default: every operation). */
  tools?: readonly Name[];
  /** Which server to be: "mcp" (default) has every tool without x-mcp `servers`; a named one adds its own. */
  server?: string;
  /**
   * "tools" (default) lists one tool per operation. "discovery" lists three meta-tools instead
   * (search_operations, describe_operation, call_operation), which keeps large APIs out of the model's context.
   */
  mode?: "tools" | "discovery";
  serverInfo?: Partial<McpImplementation>;
  instructions?: string;
  /** Requests carrying any other Origin header are rejected with 403 (DNS-rebinding protection). */
  allowedOrigins?: readonly string[];
  /** How long clients may cache server/discover and tools/list results, in milliseconds (default 300000). */
  cacheTtlMs?: number;
};
export type McpJsonRpcId = string | number;
export type McpJsonRpcError = { code: number; message: string; data?: unknown };
export type McpJsonRpcResponse = { jsonrpc: "2.0"; id: McpJsonRpcId | null; result?: unknown; error?: McpJsonRpcError };
export type McpToolResult = { content: { type: "text"; text: string }[]; structuredContent?: unknown; isError?: boolean };
export type McpServer = {
  /** Transport-agnostic: one JSON-RPC message in, its response out (undefined for notifications). */
  handle(message: unknown): Promise<McpJsonRpcResponse | undefined>;
  /** Streamable HTTP transport: POST one JSON-RPC message, JSON response. */
  fetch(request: Request): Promise<Response>;
  listTools(): McpListedTool[];
  callTool(name: string, args?: unknown): Promise<McpToolResult>;
};

/** The MCP revision this server speaks natively; it is stateless, so every request names it. */
export const mcpProtocolVersion = "2026-07-28";
/** Earlier revisions, served without sessions to clients that open with initialize. Newest first. */
export const mcpLegacyProtocolVersions = ["2025-11-25", "2025-06-18", "2025-03-26"];
const mcpMetaVersion = "io.modelcontextprotocol/protocolVersion";
const mcpMetaCapabilities = "io.modelcontextprotocol/clientCapabilities";
const mcpMetaServerInfo = "io.modelcontextprotocol/serverInfo";
const mcpRequestParts = ["params", "query", "headers", "cookies", "body"] as const;
type McpPart = (typeof mcpRequestParts)[number];
// OpenAPI's names for where a parameter goes, used to prefix arguments whose names clash.
const mcpPartLocations: Record<McpPart, string> = { params: "path", query: "query", headers: "header", cookies: "cookie", body: "body" };
const mcpDiscoveryInstructions = "This server exposes an HTTP API through three tools: search_operations finds operations, describe_operation returns an operation's input schema, and call_operation calls it.";
const mcpDiscoveryTools: McpListedTool[] = [
  {
    name: "search_operations",
    title: "Search API operations",
    description: "Find API operations by keyword (matched against operation names, paths, tags and descriptions). Returns up to `limit` (default 20, max 100) names and summaries, best match first, plus `total`, the number of matching operations; an empty query matches every operation.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Keywords, e.g. \"create invoice\"." },
        limit: { type: "integer", minimum: 1, maximum: 100, default: 20 },
      },
    },
    outputSchema: {
      type: "object",
      properties: {
        total: { type: "integer" },
        operations: {
          type: "array",
          items: {
            type: "object",
            properties: { name: { type: "string" }, method: { type: "string" }, path: { type: "string" }, summary: { type: "string" } },
            required: ["name", "method", "path", "summary"],
          },
        },
      },
      required: ["total", "operations"],
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "describe_operation",
    title: "Describe an API operation",
    description: "Return an operation's method, path, description, hints, the JSON Schema of the arguments call_operation expects for it and, when documented, the JSON Schema of its result.",
    inputSchema: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
    outputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        method: { type: "string" },
        path: { type: "string" },
        title: { type: "string" },
        description: { type: "string" },
        annotations: { type: "object" },
        inputSchema: { type: "object" },
        outputSchema: { type: "object" },
      },
      required: ["name", "method", "path", "description", "annotations", "inputSchema"],
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "call_operation",
    title: "Call an API operation",
    description: "Validate the arguments against the operation's input schema (see describe_operation) and call the API. Returns the response body, or the HTTP status and body when the call fails.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        arguments: { type: "object", description: "The operation's arguments, as describe_operation's inputSchema describes them." },
      },
      required: ["name"],
    },
    annotations: {},
  },
];

function mcpIsRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function mcpJsonSchema(schema: z.ZodType, io: "input" | "output"): Record<string, unknown> | undefined {
  // Response schemas reuse components heavily, so outputs move repeated ones into $defs.
  const reused = io === "output" ? "ref" : "inline";
  try {
    const { $schema: _, ...jsonSchema } = z.toJSONSchema(schema, { io, unrepresentable: "any", reused }) as Record<string, unknown>;
    return jsonSchema;
  } catch {
    // Defensive: a schema toJSONSchema can't convert shouldn't break tools/list for every operation.
    return undefined;
  }
}

// With several request media types the body is a map of schemas; tools send JSON, so they use the JSON one
// (the generator only makes tools for operations that have one).
function mcpPartSchema(operation: ClientOperationShape, part: McpPart): z.ZodType | undefined {
  const value = operation.request[part];
  if (value instanceof z.ZodType || !mcpIsRecord(value)) return value as z.ZodType | undefined;
  const key = Object.keys(value).find((mediaType) => /^application\/(.+\+)?json$/i.test(mediaType.split(";")[0].trim()));
  return key === undefined ? undefined : (value[key] as z.ZodType);
}

// The request parts a tool takes, with their schemas.
function mcpToolParts(tool: McpToolDefinition): [McpPart, z.ZodType][] {
  const parts: [McpPart, z.ZodType][] = [];
  for (const part of mcpRequestParts) {
    const schema = part === "body" && tool.omitBody ? undefined : mcpPartSchema(tool.operation, part);
    if (schema) parts.push([part, schema]);
  }
  return parts;
}

// Tool arguments are flat: each OpenAPI parameter is an argument named as in the document, and the request body is
// `body`. A name used in two locations, or a parameter named "body", is prefixed with its location ("query_id").
// `routes` maps each argument back to its request part and key (no key: the argument is the whole part).
type McpArguments = { shape: Record<string, z.ZodType>; routes: Map<string, [McpPart, string | undefined]> };
const mcpArgumentsCache = new WeakMap<McpToolDefinition, McpArguments>();

function mcpArguments(tool: McpToolDefinition): McpArguments {
  const cached = mcpArgumentsCache.get(tool);
  if (cached) return cached;
  const fields: [McpPart, string | undefined, z.ZodType][] = [];
  for (const [part, schema] of mcpToolParts(tool)) {
    if (part !== "body" && schema instanceof z.ZodObject) {
      for (const [key, field] of Object.entries(schema.shape as Record<string, z.ZodType>)) fields.push([part, key, field]);
    } else {
      fields.push([part, undefined, schema]);
    }
  }
  const counts = new Map<string, number>();
  for (const [part, key] of fields) counts.set(key ?? part, (counts.get(key ?? part) ?? 0) + 1);
  const clashes = (key: string | undefined): boolean => key !== undefined && (counts.get(key)! > 1 || key === "body");
  // Prefixed names must not take another argument's name (a query parameter may itself be called "path_id").
  const taken = new Set(fields.filter(([, key]) => !clashes(key)).map(([part, key]) => key ?? part));
  const result: McpArguments = { shape: {}, routes: new Map() };
  for (const [part, key, schema] of fields) {
    let name = key ?? part;
    if (clashes(key)) {
      const prefixed = `${mcpPartLocations[part]}_${key}`;
      name = prefixed;
      for (let n = 2; taken.has(name); n++) name = `${prefixed}_${n}`;
      taken.add(name);
    }
    result.shape[name] = schema;
    result.routes.set(name, [part, key]);
  }
  mcpArgumentsCache.set(tool, result);
  return result;
}

function mcpInputSchema(tool: McpToolDefinition): Record<string, unknown> {
  // The validation still runs against the Zod schemas, so an open object schema only loses the hint, not the check.
  return mcpJsonSchema(z.object(mcpArguments(tool).shape), "input") ?? { type: "object" };
}

// The documented result: the 2xx JSON response schemas, when every documented 2xx response has one, so every
// successful result carries structuredContent (validated against its schema by the client).
type McpOutput = { keys: string[]; schemas: z.ZodType[] };
const mcpOutputCache = new WeakMap<McpToolDefinition, McpOutput | null>();
const mcpOutputSchemaCache = new WeakMap<McpToolDefinition, Record<string, unknown> | null>();
// A larger outputSchema is left out of tools/list (its results still carry structuredContent); some APIs, Stripe
// among them, document responses whose schemas run to hundreds of kilobytes.
const mcpMaxOutputSchemaLength = 32_768;

function mcpOutput(tool: McpToolDefinition): McpOutput | undefined {
  const cached = mcpOutputCache.get(tool);
  if (cached !== undefined) return cached ?? undefined;
  const keys = Object.keys(tool.operation.responses).filter((key) => /^2(\d\d|XX)$/i.test(key));
  const schemas: z.ZodType[] = [];
  for (const key of keys) {
    const response = tool.operation.responses[key];
    const content = mcpIsRecord(response) && mcpIsRecord(response.content) ? response.content : undefined;
    const schema = content?.["application/json"];
    if (!(schema instanceof z.ZodType)) {
      schemas.length = 0;
      break;
    }
    if (!schemas.includes(schema)) schemas.push(schema);
  }
  const output = schemas.length > 0 ? { keys, schemas } : undefined;
  mcpOutputCache.set(tool, output ?? null);
  return output;
}

function mcpOutputSchema(tool: McpToolDefinition): Record<string, unknown> | undefined {
  const cached = mcpOutputSchemaCache.get(tool);
  if (cached !== undefined) return cached ?? undefined;
  const schemas = mcpOutput(tool)?.schemas ?? [];
  const union = schemas.length > 1 ? z.union(schemas as [z.ZodType, z.ZodType, ...z.ZodType[]]) : schemas[0];
  const jsonSchema = union === undefined ? undefined : mcpJsonSchema(union, "output");
  const fits = jsonSchema !== undefined && JSON.stringify(jsonSchema).length <= mcpMaxOutputSchemaLength;
  mcpOutputSchemaCache.set(tool, fits ? jsonSchema : null);
  return fits ? jsonSchema : undefined;
}

// Which documented response a status selects, as the generated client matches it.
function mcpResponseKey(responses: Record<string, unknown>, status: number): string | undefined {
  if (responses[String(status)] !== undefined) return String(status);
  const range = `${Math.floor(status / 100)}XX`;
  return responses[range] !== undefined ? range : undefined;
}

function mcpListedTool(name: string, tool: McpToolDefinition): McpListedTool {
  const outputSchema = mcpOutputSchema(tool);
  return {
    name,
    ...(tool.title === undefined ? {} : { title: tool.title }),
    description: tool.description,
    inputSchema: mcpInputSchema(tool),
    ...(outputSchema ? { outputSchema } : {}),
    annotations: tool.annotations,
  };
}

function mcpText(text: string, isError = false): McpToolResult {
  return isError ? { content: [{ type: "text", text }], isError: true } : { content: [{ type: "text", text }] };
}

function mcpStructured(data: unknown): McpToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data };
}

function mcpStringify(data: unknown): string {
  if (data === undefined || data === "") return "";
  return typeof data === "string" ? data : JSON.stringify(data);
}

// The caller's own values, limited to the keys the schema declares. Parsing can transform values (custom formats,
// trimming), and the client sends input values, so the parsed output only says which keys to keep.
function mcpDeclared(raw: unknown, parsed: unknown): unknown {
  if (Array.isArray(raw) && Array.isArray(parsed) && raw.length === parsed.length) return raw.map((item, index) => mcpDeclared(item, parsed[index]));
  if (!mcpIsRecord(raw) || !mcpIsRecord(parsed) || Object.getPrototypeOf(parsed) !== Object.prototype) return raw;
  const kept: Record<string, unknown> = {};
  for (const key of Object.keys(parsed)) {
    if (Object.hasOwn(raw, key)) kept[key] = mcpDeclared(raw[key], parsed[key]);
  }
  return kept;
}

// When the operator sets a cookie header, the model's cookie arguments are merged into it (operator values win)
// instead of replacing it; `input.cookies` is consumed so the client doesn't overwrite the merged header.
function mcpOperatorHeaders(operator: Record<string, string>, input: Record<string, unknown>): Record<string, string> {
  const cookieKey = Object.keys(operator).find((key) => key.toLowerCase() === "cookie");
  if (cookieKey === undefined || !mcpIsRecord(input.cookies)) return operator;
  const { [cookieKey]: operatorCookie, ...rest } = operator;
  const taken = new Set(operatorCookie.split(";").map((pair) => pair.split("=")[0].trim()));
  const extra = Object.entries(input.cookies)
    .filter(([name, value]) => value !== undefined && !taken.has(name))
    .map(([name, value]) => `${name}=${encodeURIComponent(String(value))}`);
  delete input.cookies;
  return { ...rest, cookie: [operatorCookie, ...extra].join("; ") };
}

async function mcpCallOperation(config: ClientConfig, tool: McpToolDefinition, args: unknown): Promise<McpToolResult> {
  const record = mcpIsRecord(args) ? args : {};
  const { routes } = mcpArguments(tool);
  // Split the flat arguments back into request parts; arguments the operation doesn't declare are ignored.
  const raw: Partial<Record<McpPart, unknown>> = {};
  const argumentName = new Map<string, string>();
  for (const [name, [part, key]] of routes) {
    argumentName.set(`${part}\u0000${key ?? ""}`, name);
    if (!Object.hasOwn(record, name) || record[name] === undefined) continue;
    if (key === undefined) raw[part] = record[name];
    else raw[part] = { ...(raw[part] as Record<string, unknown> | undefined), [key]: record[name] };
  }
  const issuePath = (part: McpPart, path: PropertyKey[]): string => {
    const [first, ...rest] = path.map(String);
    const name = argumentName.get(`${part}\u0000${first ?? ""}`);
    if (name !== undefined) return [name, ...rest].join(".");
    return [argumentName.get(`${part}\u0000`) ?? part, ...path.map(String)].join(".");
  };
  const input: Record<string, unknown> = {};
  const issues: { path: string; message: string }[] = [];
  for (const [part, schema] of mcpToolParts(tool)) {
    let value = raw[part];
    // Parameter groups with no arguments given are empty objects; a missing body stays missing.
    if (value === undefined && part !== "body" && !schema.safeParse(undefined).success) value = {};
    // Each part is checked against its own schema, so the operation's refinements and strictness still apply.
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) issues.push({ path: issuePath(part, issue.path), message: issue.message });
    } else if (value !== undefined) {
      // Keys the operation doesn't declare never reach the API.
      input[part] = mcpDeclared(value, parsed.data);
    }
  }
  for (const [key, value] of Object.entries(mcpIsRecord(input.params) ? input.params : {})) {
    // "", "." and ".." survive encodeURIComponent and would resolve to a different endpoint; String() is what the URL gets.
    if (["", ".", ".."].includes(String(value))) issues.push({ path: issuePath("params", [key]), message: "Path parameters cannot be empty, \".\" or \"..\"" });
  }
  if (issues.length > 0) return mcpText(JSON.stringify({ error: "Invalid arguments", issues }), true);
  // The body's media type goes first, so an operator-set content-type still wins.
  const headers = { ...(tool.contentType && input.body !== undefined ? { "content-type": tool.contentType } : {}), ...mcpOperatorHeaders(config.headers ?? {}, input) };
  let result: Awaited<ReturnType<typeof clientRequest>>;
  try {
    // The operator's headers go last so tool arguments cannot override them.
    result = await clientRequest(config, tool.operation, input as ClientOperationInput<ClientOperationShape["request"]>, { headers });
  } catch (error) {
    return mcpText(`Request failed: ${(error as Error).message}`, true);
  }
  const body = mcpStringify(result.data);
  if (!result.response.ok) return mcpText(body ? `HTTP ${result.status}\n${body}` : `HTTP ${result.status}`, true);
  const output = mcpOutput(tool);
  const key = mcpResponseKey(tool.operation.responses, result.status);
  // An undocumented or malformed success is an error, since results promise structuredContent matching outputSchema.
  const undocumented = output !== undefined && !(key !== undefined && output.keys.includes(key));
  const responseIssues = result.success ? undefined : result.issues;
  if (undocumented || responseIssues) {
    const lines = [`HTTP ${result.status}`, undocumented ? "The response status is not documented." : "The response did not match the documented schema."];
    if (!undocumented && responseIssues) lines.push(JSON.stringify(responseIssues.map((issue) => ({ path: issue.path.map(String).join("."), message: issue.message }))));
    if (body) lines.push(body);
    return mcpText(lines.join("\n"), true);
  }
  if (output) return mcpStructured(result.data);
  return mcpText(body || `HTTP ${result.status}`);
}

// Query words that would match nearly everything.
const mcpSearchStopwords = new Set(["a", "an", "and", "all", "by", "for", "from", "in", "is", "my", "of", "on", "or", "the", "to", "with"]);
// What people call each method, so "create invoice" finds POST /invoices.
const mcpMethodWords: Record<string, string[]> = {
  get: ["get", "list", "read", "fetch", "find", "show", "retrieve", "search"],
  post: ["post", "create", "add", "new", "send", "submit"],
  put: ["put", "update", "replace", "set"],
  patch: ["patch", "update", "edit", "modify"],
  delete: ["delete", "remove", "destroy"],
};

function mcpSearchWords(value: string): string[] {
  return value
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    // Plurals match singulars ("invoices" and "invoice", "cancels" and "cancel").
    .map((word) => (word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word));
}

function mcpSearch(enabled: Map<string, McpToolDefinition>, args: Record<string, unknown>): McpToolResult {
  const terms = typeof args.query === "string" ? mcpSearchWords(args.query).filter((term) => !mcpSearchStopwords.has(term)) : [];
  const limit = typeof args.limit === "number" && args.limit >= 1 ? Math.min(Math.floor(args.limit), 100) : 20;
  const scored: { score: number; name: string; tool: McpToolDefinition }[] = [];
  for (const [name, tool] of enabled) {
    const tags = (tool.operation as { tags?: readonly string[] }).tags ?? [];
    const fields: [string[], number][] = [
      [mcpSearchWords(name), 3],
      [mcpSearchWords(tool.operation.path), 2],
      [tags.flatMap(mcpSearchWords), 2],
      [mcpMethodWords[tool.operation.method] ?? [tool.operation.method], 1],
      [mcpSearchWords(`${tool.title ?? ""} ${tool.description}`), 1],
    ];
    let matched = 0;
    let weight = 0;
    for (const term of terms) {
      // Prefix matches count ("invoice" finds "invoices"); whole-word matches count a little more.
      let best = 0;
      for (const [words, fieldWeight] of fields) {
        if (words.includes(term)) best = Math.max(best, fieldWeight + 0.5);
        else if (words.some((word) => word.startsWith(term))) best = Math.max(best, fieldWeight);
      }
      if (best > 0) matched++;
      weight += best;
    }
    // Matching more of the query beats matching one word strongly.
    if (terms.length === 0 || matched > 0) scored.push({ score: matched * 10 + weight, name, tool });
  }
  // Ties go to the shorter, more general name (GetCustomers before GetCustomersCustomerCards).
  scored.sort((a, b) => b.score - a.score || a.name.length - b.name.length || a.name.localeCompare(b.name));
  const operations = scored.slice(0, limit).map(({ name, tool }) => ({
    name,
    method: tool.operation.method.toUpperCase(),
    path: tool.operation.path,
    summary: tool.title ?? tool.description.split("\n")[0],
  }));
  return mcpStructured({ total: scored.length, operations });
}

function mcpDescribe(name: string, tool: McpToolDefinition): McpToolResult {
  const { name: _, ...listed } = mcpListedTool(name, tool);
  return mcpStructured({ name, method: tool.operation.method.toUpperCase(), path: tool.operation.path, ...listed });
}

// HTTP status for a JSON-RPC error: the spec fixes 404 for unknown methods; request errors are 400.
function mcpErrorStatus(code: number): number {
  if (code === -32601) return 404;
  return code === -32603 ? 500 : 400;
}

function mcpRpcError(id: McpJsonRpcId | null, code: number, message: string, data?: unknown): McpJsonRpcResponse {
  return { jsonrpc: "2.0", id, error: data === undefined ? { code, message } : { code, message, data } };
}

function mcpUnsupportedVersion(id: McpJsonRpcId | null, requested: unknown): McpJsonRpcResponse {
  return mcpRpcError(id, -32022, `Unsupported protocol version; this server supports ${mcpProtocolVersion}, or the 2025 revisions through initialize`, {
    supported: [mcpProtocolVersion],
    requested: typeof requested === "string" ? requested : null,
  });
}

function mcpJson(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

function mcpCorsHeaders(origin: string | null): Record<string, string> {
  return origin ? { "access-control-allow-origin": origin, vary: "origin" } : {};
}

// Mcp-Name values outside plain ASCII arrive as =?base64?...?= (UTF-8).
function mcpHeaderValue(value: string | null): string | null {
  const encoded = value === null ? null : /^=\?base64\?(.*)\?=$/i.exec(value);
  if (!encoded) return value;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(atob(encoded[1]), (char) => char.charCodeAt(0)));
  } catch {
    return null;
  }
}

// Streamable HTTP mirrors the method, tool name and protocol version into headers so gateways can route without
// reading the body; the server must reject requests whose headers are missing or disagree with the body.
function mcpHeaderMismatch(request: Request, message: Record<string, unknown>): string | undefined {
  const params = mcpIsRecord(message.params) ? message.params : {};
  const meta = mcpIsRecord(params._meta) ? params._meta : {};
  const version = request.headers.get("mcp-protocol-version");
  if (version === null) return "Missing MCP-Protocol-Version header";
  if (typeof meta[mcpMetaVersion] === "string" && version !== meta[mcpMetaVersion]) return "MCP-Protocol-Version header does not match _meta";
  if (request.headers.get("mcp-method") !== message.method) return "Mcp-Method header is missing or does not match the method";
  if (message.method === "tools/call" && mcpHeaderValue(request.headers.get("mcp-name")) !== params.name) return "Mcp-Name header is missing or does not match the tool name";
  return undefined;
}

function mcpIsModern(message: Record<string, unknown>): boolean {
  const params = mcpIsRecord(message.params) ? message.params : {};
  return message.method !== "initialize" && mcpIsRecord(params._meta) && typeof params._meta[mcpMetaVersion] === "string";
}

// Earlier revisions send MCP-Protocol-Version after initialize (2025-06-18 on) or not at all (2025-03-26).
function mcpLegacyHeaderMismatch(request: Request, message: Record<string, unknown>): string | undefined {
  const version = request.headers.get("mcp-protocol-version");
  // Notifications from current clients carry no _meta, so the current version passes too.
  if (version !== null && version !== mcpProtocolVersion && !mcpLegacyProtocolVersions.includes(version)) {
    return `Unsupported MCP-Protocol-Version header: ${version}`;
  }
  // Those revisions send no routing headers, but a gateway may still route on ones that are present.
  const method = request.headers.get("mcp-method");
  if (method !== null && method !== message.method) return "Mcp-Method header does not match the method";
  const name = request.headers.get("mcp-name");
  const params = mcpIsRecord(message.params) ? message.params : {};
  if (name !== null && mcpHeaderValue(name) !== params.name) return "Mcp-Name header does not match the tool name";
  return undefined;
}

export function mcpCreate<Tools extends Record<string, McpToolDefinition>>(
  tools: Tools,
  defaults: { serverInfo: McpImplementation; baseUrl?: string; servers: readonly string[] },
  config: McpServerConfig<Extract<keyof Tools, string>>,
): McpServer {
  const baseUrl = config.baseUrl ?? defaults.baseUrl;
  if (!baseUrl) throw new Error("createMcpServer: baseUrl is required because the document declares no absolute server URL.");
  const { tools: allowlist, server = "mcp", mode = "tools", serverInfo, instructions, allowedOrigins, cacheTtlMs, ...rest } = config;
  if (!defaults.servers.includes(server)) throw new Error(`createMcpServer: no MCP server is named ${server}.`);
  const clientConfig: ClientConfig = { ...rest, baseUrl };
  const discovery = mode === "discovery";
  // The tool list is the same for every caller, so shared caches may keep it.
  const cache = { ttlMs: typeof cacheTtlMs === "number" && cacheTtlMs >= 0 ? Math.floor(cacheTtlMs) : 300_000, cacheScope: "public" };
  const identity = server === "mcp" ? defaults.serverInfo : { ...defaults.serverInfo, name: `${defaults.serverInfo.name} (${server})` };
  const resultMeta = { [mcpMetaServerInfo]: { ...identity, ...serverInfo } };
  const serverInstructions = instructions ?? (discovery ? mcpDiscoveryInstructions : undefined);
  const enabled = new Map<string, McpToolDefinition>();
  for (const [name, tool] of Object.entries(tools)) {
    if (tool.servers && !tool.servers.includes(server)) continue;
    if (!allowlist || allowlist.includes(name as Extract<keyof Tools, string>)) enabled.set(name, tool);
  }
  let listed: McpListedTool[] | undefined;
  const listTools = (): McpListedTool[] => {
    listed ??= discovery ? mcpDiscoveryTools : Array.from(enabled, ([name, tool]) => mcpListedTool(name, tool));
    return listed;
  };
  const hasTool = (name: string): boolean => (discovery ? mcpDiscoveryTools.some((tool) => tool.name === name) : enabled.has(name));
  const callTool = async (name: string, args?: unknown): Promise<McpToolResult> => {
    if (!hasTool(name)) return mcpText(`Unknown tool: ${name}`, true);
    if (!discovery) return mcpCallOperation(clientConfig, enabled.get(name)!, args);
    const record = mcpIsRecord(args) ? args : {};
    if (name === "search_operations") return mcpSearch(enabled, record);
    const operationName = typeof record.name === "string" ? record.name : "";
    const tool = enabled.get(operationName);
    if (!tool) return mcpText(`Unknown operation: ${operationName}. Use search_operations to find one.`, true);
    return name === "describe_operation" ? mcpDescribe(operationName, tool) : mcpCallOperation(clientConfig, tool, record.arguments);
  };
  const result = (id: McpJsonRpcId, body: Record<string, unknown>): McpJsonRpcResponse => ({
    jsonrpc: "2.0",
    id,
    result: { resultType: "complete", ...body, _meta: resultMeta },
  });
  const callResult = async (id: McpJsonRpcId, params: Record<string, unknown>, wrap: (id: McpJsonRpcId, body: Record<string, unknown>) => McpJsonRpcResponse): Promise<McpJsonRpcResponse> => {
    const name = params.name;
    if (typeof name !== "string" || !hasTool(name)) return mcpRpcError(id, -32602, `Unknown tool: ${String(name)}`);
    return wrap(id, await callTool(name, params.arguments));
  };
  const legacyResult = (id: McpJsonRpcId, body: Record<string, unknown>): McpJsonRpcResponse => ({ jsonrpc: "2.0", id, result: body });
  // The 2025 revisions without sessions: initialize names a version both sides speak, then tools work as usual.
  const handleLegacy = async (id: McpJsonRpcId, method: string, params: Record<string, unknown>): Promise<McpJsonRpcResponse> => {
    switch (method) {
      case "initialize": {
        const requested = params.protocolVersion;
        const protocolVersion = typeof requested === "string" && mcpLegacyProtocolVersions.includes(requested) ? requested : mcpLegacyProtocolVersions[0];
        return legacyResult(id, {
          protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { ...identity, ...serverInfo },
          ...(serverInstructions === undefined ? {} : { instructions: serverInstructions }),
        });
      }
      case "ping":
        return legacyResult(id, {});
      case "tools/list":
        return legacyResult(id, { tools: listTools() });
      case "tools/call":
        return callResult(id, params, legacyResult);
      default:
        return mcpRpcError(id, -32601, `Method not found: ${method}`);
    }
  };
  const handle = async (message: unknown): Promise<McpJsonRpcResponse | undefined> => {
    if (!mcpIsRecord(message) || typeof message.method !== "string") return mcpRpcError(null, -32600, "Invalid request");
    // Notifications need no answer, and this server acts on none.
    if (!("id" in message)) return undefined;
    if (typeof message.id !== "string" && typeof message.id !== "number") return mcpRpcError(null, -32600, "Invalid request: id must be a string or number");
    const id = message.id;
    const params = mcpIsRecord(message.params) ? message.params : {};
    const meta = mcpIsRecord(params._meta) ? params._meta : {};
    // Clients of earlier revisions open with initialize and name no version in _meta.
    if (message.method === "initialize" || typeof meta[mcpMetaVersion] !== "string") return handleLegacy(id, message.method, params);
    if (meta[mcpMetaVersion] !== mcpProtocolVersion) return mcpUnsupportedVersion(id, meta[mcpMetaVersion]);
    if (!mcpIsRecord(meta[mcpMetaCapabilities])) return mcpRpcError(id, -32602, `Missing _meta["${mcpMetaCapabilities}"]`);
    switch (message.method) {
      case "server/discover":
        return result(id, {
          supportedVersions: [mcpProtocolVersion],
          capabilities: { tools: {} },
          ...(serverInstructions === undefined ? {} : { instructions: serverInstructions }),
          ...cache,
        });
      case "tools/list":
        return result(id, { tools: listTools(), ...cache });
      case "tools/call":
        return callResult(id, params, result);
      default:
        return mcpRpcError(id, -32601, `Method not found: ${message.method}`);
    }
  };
  const fetchHandler = async (request: Request): Promise<Response> => {
    const origin = request.headers.get("origin");
    if (origin && !(allowedOrigins ?? []).includes(origin)) return mcpJson(403, mcpRpcError(null, -32000, "Origin not allowed"));
    const cors = mcpCorsHeaders(origin);
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          ...cors,
          "access-control-allow-methods": "POST",
          "access-control-allow-headers": "authorization, content-type, accept, mcp-protocol-version, mcp-method, mcp-name",
          "access-control-max-age": "86400",
        },
      });
    }
    if (request.method !== "POST") return new Response(null, { status: 405, headers: { ...cors, allow: "POST, OPTIONS" } });
    let message: unknown;
    try {
      message = await request.json();
    } catch {
      return mcpJson(400, mcpRpcError(null, -32700, "Parse error"), cors);
    }
    if (Array.isArray(message)) return mcpJson(400, mcpRpcError(null, -32600, "Batch requests are not supported"), cors);
    if (mcpIsRecord(message) && typeof message.method === "string") {
      const mismatch = mcpIsModern(message) ? mcpHeaderMismatch(request, message) : mcpLegacyHeaderMismatch(request, message);
      const id = typeof message.id === "string" || typeof message.id === "number" ? message.id : null;
      if (mismatch) return mcpJson(400, mcpRpcError(id, -32020, mismatch), cors);
    }
    const response = await handle(message);
    if (response === undefined) return new Response(null, { status: 202, headers: cors });
    return mcpJson(response.error ? mcpErrorStatus(response.error.code) : 200, response, cors);
  };
  return { handle, fetch: fetchHandler, listTools, callTool };
}

export const mcpTools = {
  updatePet: {
    operation: updatePetOperation,
    title: "Update an existing pet.",
    description: "Update an existing pet.\n\nUpdate an existing pet by Id.",
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
    },
  },
  addPet: {
    operation: addPetOperation,
    title: "Add a new pet to the store.",
    description: "Add a new pet to the store.",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
    },
  },
  findPetsByStatus: {
    operation: findPetsByStatusOperation,
    title: "Finds Pets by status.",
    description: "Finds Pets by status.\n\nMultiple status values can be provided with comma separated strings.",
    annotations: {
      readOnlyHint: true,
    },
  },
  findPetsByTags: {
    operation: findPetsByTagsOperation,
    title: "Finds Pets by tags.",
    description: "Finds Pets by tags.\n\nMultiple tags can be provided with comma separated strings. Use tag1, tag2, tag3 for testing.",
    annotations: {
      readOnlyHint: true,
    },
  },
  getPetById: {
    operation: getPetByIdOperation,
    title: "Find pet by ID.",
    description: "Find pet by ID.\n\nReturns a single pet.",
    annotations: {
      readOnlyHint: true,
    },
  },
  updatePetWithForm: {
    operation: updatePetWithFormOperation,
    title: "Updates a pet in the store with form data.",
    description: "Updates a pet in the store with form data.\n\nUpdates a pet resource based on the form data.",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
    },
  },
  deletePet: {
    operation: deletePetOperation,
    title: "Deletes a pet.",
    description: "Deletes a pet.\n\nDelete a pet.",
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
    },
  },
  getInventory: {
    operation: getInventoryOperation,
    title: "Returns pet inventories by status.",
    description: "Returns pet inventories by status.\n\nReturns a map of status codes to quantities.",
    annotations: {
      readOnlyHint: true,
    },
  },
  placeOrder: {
    operation: placeOrderOperation,
    title: "Place an order for a pet.",
    description: "Place an order for a pet.\n\nPlace a new order in the store.",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
    },
  },
  getOrderById: {
    operation: getOrderByIdOperation,
    title: "Find purchase order by ID.",
    description: "Find purchase order by ID.\n\nFor valid response try integer IDs with value <= 5 or > 10. Other values will generate exceptions.",
    annotations: {
      readOnlyHint: true,
    },
  },
  deleteOrder: {
    operation: deleteOrderOperation,
    title: "Delete purchase order by identifier.",
    description: "Delete purchase order by identifier.\n\nFor valid response try integer IDs with value < 1000. Anything above 1000 or non-integers will generate API errors.",
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
    },
  },
  createUser: {
    operation: createUserOperation,
    title: "Create user.",
    description: "Create user.\n\nThis can only be done by the logged in user.",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
    },
  },
  createUsersWithListInput: {
    operation: createUsersWithListInputOperation,
    title: "Creates list of users with given input array.",
    description: "Creates list of users with given input array.",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
    },
  },
  loginUser: {
    operation: loginUserOperation,
    title: "Logs user into the system.",
    description: "Logs user into the system.\n\nLog into the system.",
    annotations: {
      readOnlyHint: true,
    },
  },
  logoutUser: {
    operation: logoutUserOperation,
    title: "Logs out current logged in user session.",
    description: "Logs out current logged in user session.\n\nLog user out of the system.",
    annotations: {
      readOnlyHint: true,
    },
  },
  getUserByName: {
    operation: getUserByNameOperation,
    title: "Get user by user name.",
    description: "Get user by user name.\n\nGet user detail based on username.",
    annotations: {
      readOnlyHint: true,
    },
  },
  updateUser: {
    operation: updateUserOperation,
    title: "Update user resource.",
    description: "Update user resource.\n\nThis can only be done by the logged in user.",
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
    },
  },
  deleteUser: {
    operation: deleteUserOperation,
    title: "Delete user resource.",
    description: "Delete user resource.\n\nThis can only be done by the logged in user.",
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
    },
  },
} satisfies Record<string, McpToolDefinition>;

export type McpToolName = keyof typeof mcpTools;

export const mcpServerInfo: McpImplementation = {
  name: "Swagger Petstore - OpenAPI 3.0",
  version: "1.0.27",
};

export const mcpDefaultBaseUrl: string | undefined = "https://petstore3.swagger.io/api/v3";

/** The MCP servers: "mcp" and each name in an x-mcp `servers` list. The worker serves each at /<name>. */
export const mcpServers = ["mcp"] as const;

export type McpServerName = (typeof mcpServers)[number];

export function createMcpServer(config: McpServerConfig<McpToolName> & { server?: McpServerName } = {}): McpServer {
  return mcpCreate(mcpTools, { serverInfo: mcpServerInfo, baseUrl: mcpDefaultBaseUrl, servers: mcpServers }, config);
}
