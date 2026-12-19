import type { ResolvedOptions } from "./core.js";
import { type ConversionDiagnostic, diagnostic } from "./diagnostics.js";
import { asRecord, escapePointer, jsonLiteral, objectExpression, operationBaseName, unescapePointer } from "./emit.js";
import type { OperationEntry, OperationsResult } from "./operations.js";

export interface McpFunctionsResult {
  lines: string[];
  /** Operation exports the tools reference (operations without a JSON body are skipped). */
  exportNames: string[];
}

export function convertMcpFunctions(
  operations: OperationsResult,
  documentObject: Record<string, unknown> | undefined,
  shared: { options: ResolvedOptions; diagnostics: ConversionDiagnostic[] },
): McpFunctionsResult {
  const usedNames = new Set<string>();
  const tools: Record<string, string> = {};
  const exportNames: string[] = [];
  const rootEnabled = rootMcpEnabled(documentObject, shared);
  const checkedPaths = new Set<string>();
  for (const entry of operations.entries) {
    const extension = mcpExtension(entry, rootEnabled, shared, checkedPaths);
    if (!extension.enabled) {
      continue;
    }
    const body = bodyPlan(entry, documentObject, shared.options.mediaTypes);
    if (body.kind === "skip" || body.kind === "omit") {
      const consequence =
        body.kind === "skip"
          ? "the operation gets no tool, since its body is required or it is a POST, PUT or PATCH"
          : "it is optional, so the tool omits it";
      shared.diagnostics.push(
        diagnostic(
          "unsupported.mcpRequestBody",
          `MCP tools send JSON, and this request body has no configured JSON media type (see mediaTypes); ${consequence}.`,
          `${entry.operationPath}/requestBody`,
          shared.options,
        ),
      );
      if (body.kind === "skip") {
        continue;
      }
    }
    // MCP tool names allow [A-Za-z0-9_.-]; identifiers may also contain "$".
    const base =
      extension.name ?? operationBaseName(entry.exportName, shared.options.operationNameSuffix).replace(/\$/g, "_");
    const name = uniqueToolName(base, usedNames, entry, shared);
    tools[name] = toolExpression(entry, body, extension);
    exportNames.push(entry.exportName);
  }

  const info = asRecord(documentObject?.info);
  const serverInfo = {
    name: jsonLiteral(typeof info?.title === "string" && info.title ? info.title : "api")!,
    version: jsonLiteral(typeof info?.version === "string" && info.version ? info.version : "0.0.0")!,
  };
  const baseUrl = defaultBaseUrl(documentObject);

  return {
    exportNames,
    lines: [
      "",
      `export const mcpTools = ${objectExpression(tools, 0)} satisfies Record<string, McpToolDefinition>;`,
      "",
      "export type McpToolName = keyof typeof mcpTools;",
      "",
      `export const mcpServerInfo: McpImplementation = ${objectExpression(serverInfo, 0)};`,
      "",
      `export const mcpDefaultBaseUrl: string | undefined = ${baseUrl === undefined ? "undefined" : jsonLiteral(baseUrl)};`,
      "",
      "export function createMcpServer(config: McpServerConfig<McpToolName> = {}): McpServer {",
      "  return mcpCreate(mcpTools, { serverInfo: mcpServerInfo, baseUrl: mcpDefaultBaseUrl }, config);",
      "}",
    ],
  };
}

type BodyPlan = { kind: "none" } | { kind: "json"; contentType: string } | { kind: "omit" } | { kind: "skip" };

// Tools send the first configured JSON media type the body offers. Without one, an optional body is left out,
// except for POST/PUT/PATCH, which get no tool.
function bodyPlan(
  entry: OperationEntry,
  documentObject: Record<string, unknown> | undefined,
  mediaTypes: readonly string[],
): BodyPlan {
  let body = asRecord(entry.operation.requestBody);
  const prefix = "#/components/requestBodies/";
  if (typeof body?.$ref === "string" && body.$ref.startsWith(prefix)) {
    const bodies = asRecord(asRecord(documentObject?.components)?.requestBodies);
    body = asRecord(bodies?.[unescapePointer(body.$ref.slice(prefix.length))]);
  }
  const content = asRecord(body?.content);
  if (!content || Object.keys(content).length === 0) {
    return { kind: "none" };
  }
  const contentType = mediaTypes.find((mediaType) => content[mediaType] !== undefined && isJsonMediaType(mediaType));
  if (contentType !== undefined) {
    return { kind: "json", contentType };
  }
  // Dropping the body of a POST/PUT/PATCH would run the mutation without the caller's data, so those are skipped.
  const mutatesWithBody = entry.method === "post" || entry.method === "put" || entry.method === "patch";
  return body?.required === true || mutatesWithBody ? { kind: "skip" } : { kind: "omit" };
}

function isJsonMediaType(mediaType: string): boolean {
  return /^application\/(.+\+)?json$/i.test(mediaType.split(";")[0].trim());
}

function toolExpression(entry: OperationEntry, body: BodyPlan, extension: McpExtension): string {
  const summary = text(entry.operation.summary);
  const details = text(entry.operation.description);
  const parts = [summary, details !== summary ? details : undefined].filter((part) => part !== undefined);
  let description = parts.length > 0 ? parts.join("\n\n") : `${entry.method.toUpperCase()} ${entry.pathKey}`;
  if (entry.operation.deprecated === true) {
    description = `Deprecated. ${description}`;
  }
  const title = extension.title ?? summary;

  const properties: Record<string, string> = { operation: entry.exportName };
  if (title !== undefined) {
    properties.title = jsonLiteral(title)!;
  }
  // An x-mcp description is used as written, without the summary or the "Deprecated." prefix.
  properties.description = jsonLiteral(extension.description ?? description)!;
  // application/json is what the client sends by default.
  if (body.kind === "json" && body.contentType !== "application/json") {
    properties.contentType = jsonLiteral(body.contentType)!;
  }
  if (body.kind === "omit") {
    properties.omitBody = "true";
  }
  properties.annotations = objectExpression({ ...annotations(entry.method), ...extension.annotations }, 0);
  return objectExpression(properties, 0);
}

const mcpHintNames = ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"] as const;
const mcpToolNamePattern = /^[A-Za-z0-9_.-]{1,128}$/;

interface McpExtension {
  enabled: boolean;
  name?: string;
  title?: string;
  description?: string;
  annotations: Record<string, string>;
}

interface McpShared {
  options: ResolvedOptions;
  diagnostics: ConversionDiagnostic[];
}

function reportMcpExtension(shared: McpShared, path: string, message: string): void {
  shared.diagnostics.push(diagnostic("invalid.mcpExtension", message, path, shared.options));
}

// Suffixes until the name is free (x, x, x_2 gives x, x_2, x_2_2). "__proto__" would set the prototype of the
// generated object literal instead of adding a tool, so it is never free.
function uniqueToolName(base: string, used: Set<string>, entry: OperationEntry, shared: McpShared): string {
  let name = base;
  for (let count = 2; used.has(name) || name === "__proto__"; count++) {
    name = `${base}_${count}`;
  }
  if (name !== base) {
    shared.diagnostics.push({
      level: "warning",
      code: "name.collision",
      path: entry.operationPath,
      message: `MCP tool name "${base}" collided; using "${name}".`,
    });
  }
  used.add(name);
  return name;
}

/**
 * `x-mcp`: a boolean at the root, path item or operation (the most specific wins), or on an operation
 * `{ enabled?, name?, title?, description?, annotations? }`. A root-level object is Redocly's server metadata: ignored.
 */
function rootMcpEnabled(documentObject: Record<string, unknown> | undefined, shared: McpShared): boolean {
  const value = documentObject?.["x-mcp"];
  if (typeof value === "boolean") {
    return value;
  }
  if (value !== undefined && !asRecord(value)) {
    reportMcpExtension(shared, "#/x-mcp", "x-mcp at the root must be true or false.");
  }
  return true;
}

/** Whether x-mcp gives an operation a tool, without reporting malformed values (convertMcpFunctions reports them). */
export function operationMcpEnabled(
  documentObject: Record<string, unknown>,
  pathItem: Record<string, unknown>,
  operation: Record<string, unknown>,
): boolean {
  const root = documentObject["x-mcp"];
  const pathValue = pathItem["x-mcp"];
  const inherited = typeof pathValue === "boolean" ? pathValue : typeof root === "boolean" ? root : true;
  const value = operation["x-mcp"];
  if (typeof value === "boolean") {
    return value;
  }
  const enabled = asRecord(value)?.enabled;
  return typeof enabled === "boolean" ? enabled : inherited;
}

function mcpExtension(
  entry: OperationEntry,
  rootEnabled: boolean,
  shared: McpShared,
  checkedPaths: Set<string>,
): McpExtension {
  const pathPointer = `#/paths/${escapePointer(entry.pathKey)}/x-mcp`;
  const pathValue = entry.pathItem["x-mcp"];
  // A path item is shared by its operations, so it is reported once.
  if (pathValue !== undefined && typeof pathValue !== "boolean" && !checkedPaths.has(pathPointer)) {
    reportMcpExtension(shared, pathPointer, "x-mcp on a path item must be true or false.");
  }
  checkedPaths.add(pathPointer);
  const inherited = typeof pathValue === "boolean" ? pathValue : rootEnabled;

  const value = entry.operation["x-mcp"];
  if (value === undefined) {
    return { enabled: inherited, annotations: {} };
  }
  if (typeof value === "boolean") {
    return { enabled: value, annotations: {} };
  }
  const object = asRecord(value);
  if (!object) {
    reportMcpExtension(shared, `${entry.operationPath}/x-mcp`, "x-mcp on an operation must be a boolean or an object.");
    return { enabled: inherited, annotations: {} };
  }
  return mcpOverrides(object, inherited, `${entry.operationPath}/x-mcp`, shared);
}

function mcpOverrides(
  object: Record<string, unknown>,
  inherited: boolean,
  pointer: string,
  shared: McpShared,
): McpExtension {
  const extension: McpExtension = { enabled: inherited, annotations: {} };
  for (const [key, field] of Object.entries(object)) {
    const path = `${pointer}/${escapePointer(key)}`;
    switch (key) {
      case "enabled":
        if (typeof field === "boolean") {
          extension.enabled = field;
        } else {
          reportMcpExtension(shared, path, "x-mcp.enabled must be true or false.");
        }
        break;
      case "name":
        if (typeof field === "string" && mcpToolNamePattern.test(field) && field !== "__proto__") {
          extension.name = field;
        } else {
          reportMcpExtension(
            shared,
            path,
            'x-mcp.name must be 1-128 characters of A-Z, a-z, 0-9, _, - or ., and not "__proto__".',
          );
        }
        break;
      case "title":
      case "description":
        if (typeof field === "string" && field.trim()) {
          extension[key] = field.trim();
        } else {
          reportMcpExtension(shared, path, `x-mcp.${key} must be a non-empty string.`);
        }
        break;
      case "annotations":
        extension.annotations = mcpAnnotationOverrides(field, path, shared);
        break;
      default:
        shared.diagnostics.push(
          diagnostic(
            "unsupported.mcpExtension",
            `Unknown x-mcp key "${key}"; supported keys are enabled, name, title, description and annotations.`,
            path,
            shared.options,
          ),
        );
    }
  }
  return extension;
}

function mcpAnnotationOverrides(value: unknown, path: string, shared: McpShared): Record<string, string> {
  const hints = asRecord(value);
  if (!hints) {
    reportMcpExtension(shared, path, "x-mcp.annotations must be an object.");
    return {};
  }
  const overrides: Record<string, string> = {};
  for (const [hint, hintValue] of Object.entries(hints)) {
    if ((mcpHintNames as readonly string[]).includes(hint) && typeof hintValue === "boolean") {
      overrides[hint] = String(hintValue);
    } else {
      reportMcpExtension(
        shared,
        `${path}/${escapePointer(hint)}`,
        `x-mcp.annotations accepts boolean ${mcpHintNames.join(", ")}; "${hint}" is not one of them or not a boolean.`,
      );
    }
  }
  return overrides;
}

// Hints follow MCP defaults: destructiveHint defaults to true, idempotentHint to false.
function annotations(method: string): Record<string, string> {
  switch (method) {
    case "get":
    case "head":
    case "options":
    case "trace":
      return { readOnlyHint: "true" };
    case "put":
    case "delete":
      return { readOnlyHint: "false", destructiveHint: "true", idempotentHint: "true" };
    case "post":
      return { readOnlyHint: "false", destructiveHint: "false" };
    default:
      return { readOnlyHint: "false", destructiveHint: "true" };
  }
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

// First server URL that is absolute and has no {variables}; relative or templated URLs need an explicit baseUrl.
function defaultBaseUrl(documentObject: Record<string, unknown> | undefined): string | undefined {
  const servers = Array.isArray(documentObject?.servers) ? documentObject.servers : [];
  for (const server of servers) {
    const url = asRecord(server)?.url;
    if (typeof url === "string" && /^https?:\/\//.test(url) && !url.includes("{")) {
      return url;
    }
  }
  return undefined;
}

export function mcpWorkerLines(mcpModule: string): string[] {
  return [
    `import { createMcpServer } from "${mcpModule}";`,
    "",
    "// Cloudflare Workers entry point serving MCP (Streamable HTTP) at /mcp. Set API_BASE_URL as a var and",
    "// secrets with `wrangler secret put`. Also runs on any runtime with a fetch-style default export (Bun, Deno).",
    "export interface Env {",
    "  /** Upstream API base URL; defaults to the document's first absolute server URL. */",
    "  API_BASE_URL?: string;",
    "  /** Bearer token sent to the upstream API. Requires MCP_AUTH_TOKEN, so anonymous callers can't spend it. */",
    "  API_TOKEN?: string;",
    "  /** When set, callers must send `Authorization: Bearer <MCP_AUTH_TOKEN>`. Without both tokens, the caller's own bearer token is forwarded. */",
    "  MCP_AUTH_TOKEN?: string;",
    "  /** Comma-separated origins allowed to call from a browser. */",
    "  MCP_ALLOWED_ORIGINS?: string;",
    '  /** "discovery" exposes search_operations/describe_operation/call_operation instead of one tool per operation. */',
    '  MCP_TOOL_MODE?: "tools" | "discovery";',
    "  /** OAuth issuer URL. When set, the worker publishes protected-resource metadata and challenges missing or rejected tokens. */",
    "  MCP_AUTHORIZATION_SERVER?: string;",
    "}",
    "",
    'const mcpResourceMetadataPath = "/.well-known/oauth-protected-resource";',
    "",
    "function mcpOAuthChallenge(request: Request, allowedOrigins: string[] | undefined, error?: string): Response {",
    "  const url = new URL(request.url);",
    '  const params = [`resource_metadata="${url.origin}${mcpResourceMetadataPath}/mcp"`, ...(error ? [`error="${error}"`] : [])];',
    '  const headers: Record<string, string> = { "www-authenticate": `Bearer ${params.join(", ")}` };',
    '  const origin = request.headers.get("origin");',
    "  if (origin && allowedOrigins?.includes(origin)) {",
    '    Object.assign(headers, { "access-control-allow-origin": origin, "access-control-expose-headers": "www-authenticate", vary: "origin" });',
    "  }",
    '  return new Response("Unauthorized", { status: 401, headers });',
    "}",
    "",
    "function mcpTimingSafeEqual(a: string, b: string): boolean {",
    "  if (a.length !== b.length) return false;",
    "  let diff = 0;",
    "  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);",
    "  return diff === 0;",
    "}",
    "",
    "export default {",
    "  async fetch(request: Request, env: Env): Promise<Response> {",
    "    const url = new URL(request.url);",
    "    const issuer = env.MCP_AUTHORIZATION_SERVER || undefined;",
    "    if (issuer && (url.pathname === mcpResourceMetadataPath || url.pathname === `${mcpResourceMetadataPath}/mcp`)) {",
    '      const metadata = { resource: `${url.origin}/mcp`, authorization_servers: [issuer], bearer_methods_supported: ["header"] };',
    '      const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };',
    '      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });',
    "      return Response.json(metadata, { headers: cors });",
    "    }",
    '    if (url.pathname !== "/mcp") return new Response("Not found", { status: 404 });',
    "    const options = {",
    "      baseUrl: env.API_BASE_URL || undefined,",
    '      allowedOrigins: env.MCP_ALLOWED_ORIGINS?.split(",").map((origin) => origin.trim()).filter(Boolean),',
    '      mode: env.MCP_TOOL_MODE === "discovery" ? ("discovery" as const) : ("tools" as const),',
    "    };",
    "    // CORS preflight carries no credentials, so it is answered before the auth check.",
    '    if (request.method === "OPTIONS") return createMcpServer(options).fetch(request);',
    '    const authorization = request.headers.get("authorization") ?? "";',
    "    const callerToken = /^bearer /i.test(authorization) ? authorization.slice(7).trim() : undefined;",
    "    if (issuer && (env.API_TOKEN || env.MCP_AUTH_TOKEN)) {",
    '      return new Response("Misconfigured: MCP_AUTHORIZATION_SERVER forwards the caller\'s token, so API_TOKEN and MCP_AUTH_TOKEN must be unset", { status: 500 });',
    "    }",
    "    if (env.API_TOKEN && !env.MCP_AUTH_TOKEN) {",
    '      return new Response("Misconfigured: API_TOKEN requires MCP_AUTH_TOKEN", { status: 500 });',
    "    }",
    "    if (env.MCP_AUTH_TOKEN && !(callerToken && mcpTimingSafeEqual(callerToken, env.MCP_AUTH_TOKEN))) {",
    '      return new Response("Unauthorized", { status: 401, headers: { "www-authenticate": "Bearer" } });',
    "    }",
    "    const bearerToken = env.API_TOKEN || (env.MCP_AUTH_TOKEN ? undefined : callerToken);",
    "    if (!issuer) return createMcpServer({ ...options, bearerToken }).fetch(request);",
    "    if (!callerToken) return mcpOAuthChallenge(request, options.allowedOrigins);",
    "    // A token the API rejects answers 401 over HTTP, not as a tool error, so the client signs in again.",
    "    let rejected = false;",
    "    const upstreamFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {",
    "      const response = await fetch(input, init);",
    '      if (response.status === 401 && new Headers(init?.headers).has("authorization")) rejected = true;',
    "      return response;",
    "    }) as typeof fetch;",
    "    const response = await createMcpServer({ ...options, bearerToken: callerToken, fetch: upstreamFetch }).fetch(request);",
    '    return rejected ? mcpOAuthChallenge(request, options.allowedOrigins, "invalid_token") : response;',
    "  },",
    "};",
  ];
}
