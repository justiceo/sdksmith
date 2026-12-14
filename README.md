# sdksmith

Convert OpenAPI 3.0.x and 3.1.x documents into Zod 4 validators, inferred TypeScript types, operation metadata, route maps, an optional typed client SDK, an optional typed server stub, an optional MCP server (with a Cloudflare Workers entry point), reusable component validators, security credential validators, and document metadata.

The package exposes a pure library API and a thin CLI. The library returns generated files in memory; the CLI owns reading OpenAPI files and writing generated TypeScript.

## Install

```sh
npm install sdksmith zod
```

## CLI

```sh
npx sdksmith --input openapi.yaml --output src/generated
```

JSON inputs are also supported:

```sh
npx sdksmith --input openapi.json --output src/generated
```

By default this writes three files: `api/schema.ts` (Zod schemas and reusable components), `api/operations.ts` (operation metadata, importing from `schema.ts`), and `api/router.ts` (the aggregate `routes` export and route-matching helpers, importing from `operations.ts`).

Pass `--single-file` to emit one combined file instead:

```sh
npx sdksmith --input openapi.json --output src/generated --single-file --output-file schemas.ts
```

Useful flags:

```text
--input <path>              OpenAPI YAML or JSON file. Required.
--output <dir>              Directory for generated files. Required.
--output-file <name>        Generated file name for --single-file. Default: schemas.ts.
--name-prefix <value>       Prefix for component schema exports.
--name-suffix <value>       Suffix for component schema exports. Default: Schema.
--operation-prefix <value>  Prefix for operation exports.
--operation-suffix <value>  Suffix for operation exports. Default: Operation.
--no-types                  Skip inferred schema type exports.
--no-route-map              Skip the aggregate routes export.
--no-operation-types        Skip inferred operation request and response types.
--no-security-validators    Skip security credential validators.
--no-metadata               Skip document metadata export.
--include-client            Emit a typed fetch-based client SDK (api/client.ts).
--include-server            Emit a typed server stub with handler registration and test helpers (api/server.ts).
--include-mcp               Emit an MCP server exposing each operation as a tool (api/mcp.ts; implies the client).
--include-mcp-worker        Also emit a Cloudflare Workers entry point for the MCP server (api/mcp-worker.ts).
--single-file               Emit schemas.ts instead of api/schema.ts, api/operations.ts, and api/router.ts.
--strict-objects            Generate strict object schemas where possible.
--media-type <value>        Include an additional request/response media type. Repeatable.
--exclude-deprecated        Skip deprecated operations and reusable components where possible.
--fail-on-warning           Exit non-zero when warnings are emitted.
--help                      Print CLI usage.
--version                   Print package version.
```

Diagnostics are printed to stderr as:

```text
<level> <code> <path> <message>
```

The CLI exits non-zero when conversion emits errors, or when `--fail-on-warning` is used and warnings are emitted.

## Library API

```ts
import { convertOpenApiToZod } from "sdksmith";

const result = convertOpenApiToZod(openApiDocument, {
  outputMode: "multiFile",
  includeInferredTypes: true,
  includeRouteMap: true,
});

for (const output of result.outputs) {
  console.log(output.path);
  console.log(output.contents);
}

for (const diagnostic of result.diagnostics) {
  console.error(diagnostic.level, diagnostic.code, diagnostic.path, diagnostic.message);
}
```

The library does not read files, create directories, write outputs, or exit the process.

## Generated Output

By default, generated output is split across three files that import Zod 4 and export stable TypeScript declarations:

`api/schema.ts`:

```ts
import * as z from "zod";

export const UserSchema = z.object({
  id: z.uuid(),
  email: z.email(),
  name: z.string(),
});

export type User = z.infer<typeof UserSchema>;
```

`api/operations.ts`:

```ts
import * as z from "zod";
import { UserSchema } from "./schema.js";

export const getUserOperation = {
  method: "get",
  path: "/users/{id}",
  operationId: "getUser",
  parameters: {
    path: z.object({ id: z.uuid() }),
  },
  responses: {
    200: UserSchema,
  },
} as const;
```

`api/router.ts`:

```ts
import * as z from "zod";
import { getUserOperation } from "./operations.js";

export const routes = [getUserOperation] as const;
// getRoute() and route-matching helpers follow.
```

Pass `includeClient: true` (or `--include-client` on the CLI) to additionally emit `api/client.ts`, a typed fetch-based client SDK built from the same operation metadata:

```ts
import * as z from "zod";
import { getUserOperation } from "./operations.js";
// ClientConfig, ClientResult, clientRequest, etc. follow.

export async function getUser(config: ClientConfig, input?: ClientOperationInput<typeof getUserOperation.request>, options?: ClientOptions) {
  return clientRequest(config, getUserOperation, input, options);
}

export function createClient(config: ClientConfig) {
  return { getUser: (input?, options?) => getUser(config, input, options) };
}
```

```ts
import { createClient } from "./api/client.js";

const client = createClient({ baseUrl: "https://api.example.com", bearerToken: "..." });
const result = await client.getUser({ params: { id: "..." } });
if (result.success) console.log(result.data);
```

Each generated function returns a `ClientResult<T>` (`{ success: true, status, response, data }` or `{ success: false, status, response, data, issues? }`) instead of throwing — the response body is parsed and validated against the Zod schema for the matched status (exact status, then `NXX` range, then `default`). Only `application/json` request/response bodies are specially handled in this first version; other media types still compile but aren't serialized/parsed automatically. `includeClient` defaults to `false` since this is a newer, less battle-tested surface than the rest of the generated output.

Pass `includeServer: true` (or `--include-server` on the CLI) to also emit `api/server.ts`, a typed server stub that dispatches requests through `getRoute` to the handlers you register. Every operation becomes a route you implement with one call; anything you haven't implemented answers `501 Not Implemented`:

```ts
import { createServer } from "./api/server.js";

const server = createServer();

// Plain handler: receives the parsed, validated request parts and returns the success body,
// which is sent with the operation's first declared 2xx status.
server.route.getUser(async ({ params, query }, { reply }) => {
  const user = await db.users.find(params.userId);
  return user ?? reply(404, { message: "Not found" }); // reply() is typed against the declared responses
});

// Raw handler: receives the full typed request (params, query, headers, cookies, body, plus
// method, path, url, rawHeaders and the original request object) and returns { status, body, headers? }.
server.route.updateUser.raw(async (req) => {
  await db.users.update(req.params.userId, req.body);
  return { status: 204 };
});

// Fetch-API runtimes (Bun.serve, Deno.serve, Cloudflare Workers, Hono, ...):
export default { fetch: server.fetch };

// Or any framework with already-parsed requests (Express, Fastify, Koa, ...):
app.use(async (req, res) => {
  const { status, headers, body } = await server.handle(req);
  res.status(status).set(headers).send(body);
});
```

Handler inputs, return values, and `reply()`/raw reply statuses are all inferred from the operation, so returning a body that doesn't match the response schema is a type error. Requests that match no route answer `404`, and requests that fail validation (or have an unparseable body) answer `400` with the Zod issues. A thrown handler error becomes a `500`, or whatever `onError(error, operation)` returns. `createServer({ validateResponses: true })` also checks each reply against its response schema at runtime and turns mismatches into `500`s, which is useful in development and tests.

For tests, the stub ships with example data and helpers:

- `serverExamples.<operation>` holds an example `request` (`params`, `query`, `headers`, `cookies`, `body`) and an example body per response status. Examples come from the document's `example`/`examples`; where there are none they are synthesized from the schema (`default`, `const`, `enum`, `format`, and min/max constraints are honored).
- `server.inject("getUser", overrides?)` sends the operation's example request, merged with any overrides, through the full server in-process and returns `{ status, headers, body }`. No network is involved.
- `createServer({ mock: true })` answers operations that have no handler with their example success response, which gives you a ready-made mock API (for example, as the `fetch` of the generated client).

```ts
const server = createServer({ validateResponses: true });
server.route.getUser(({ params }) => ({ id: params.userId, email: "a@example.com" }));

expect(await server.inject("getUser")).toMatchObject({ status: 200 });
expect((await server.inject("getUser", { params: { userId: "not-a-uuid" } })).status).toBe(400);
```

Pass `includeMcp: true` (or `--include-mcp` on the CLI) to emit `api/mcp.ts`, a [Model Context Protocol](https://modelcontextprotocol.io) server that exposes every operation as a tool for AI clients (Claude, Cursor, ...). Tool arguments are flat: each OpenAPI parameter is an argument named as in the document, and the request body is `body` (`getPetById({ petId: 5 })`). A parameter name used in two locations, or a parameter named `body`, gets its location as a prefix (`path_id`, `query_id`). The input schema comes from the operation's Zod request schemas through `z.toJSONSchema`. When every documented 2xx response has an `application/json` schema, the tool declares it as `outputSchema` and successful calls return the response as `structuredContent` (an `outputSchema` larger than 32 KB is left out of `tools/list`, but results still carry `structuredContent`). The tool's description comes from the operation's `summary`/`description`, and read-only/destructive/idempotent hints come from the HTTP method. Tool calls validate their arguments, drop any keys the operation doesn't declare, and then call the API through the generated client, so `includeMcp` also emits `api/client.ts`. Headers you set in `createMcpServer({ headers })` take precedence over header arguments from the model. The generated server has no dependencies beyond `zod`:

```ts
import { createMcpServer } from "./api/mcp.js";

const mcp = createMcpServer({
  baseUrl: "https://api.example.com", // defaults to the document's first absolute server URL
  bearerToken: process.env.API_TOKEN, // sent only to operations that declare `security`; also: fetch, headers
  tools: ["getUser", "listUsers"], // optional allowlist of operations
  mode: "tools", // or "discovery" for large APIs (see below)
});

// Stateless Streamable HTTP on any Fetch-API runtime (Bun.serve, Deno.serve, Hono, ...):
Bun.serve({ fetch: (request) => mcp.fetch(request) });

// Or any other transport (stdio, ...): one JSON-RPC message in, its response out.
const _meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} };
const response = await mcp.handle({ jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta } });
```

Invalid arguments, non-2xx upstream responses, and 2xx responses that are undocumented or don't match their documented schema come back as tool results with `isError: true`, so the model can see what went wrong and correct itself. Requests that carry an `Origin` header are rejected unless the origin is in `allowedOrigins`, which protects against DNS rebinding; allowed origins get CORS headers and preflight answers. Tools send JSON bodies, as the first JSON media type (`application/json` or `+json`) listed in `mediaTypes` that the operation accepts. If the operation accepts none of those, the operation gets no tool when its body is required or it is a `POST`, `PUT` or `PATCH`, since sending it without the body would run the mutation without the caller's data. Otherwise (for example a `GET` or `DELETE` with an optional form body) the tool leaves the body out. Either way there is an `unsupported.mcpRequestBody` warning. The server speaks MCP `2026-07-28`, the stateless revision: it answers `server/discover`, `tools/list` and `tools/call`, and every `2026-07-28` request must carry the protocol version and client capabilities in `_meta`. Over HTTP it also checks the `MCP-Protocol-Version`, `Mcp-Method` and `Mcp-Name` headers against the body (`400`, `-32020` on a mismatch); requests of the earlier revisions below may leave the routing headers out, but any they send must match. Clients of the earlier revisions (`2025-11-25`, `2025-06-18`, `2025-03-26`), which open with `initialize` and name no version in `_meta`, are served without sessions: `initialize` answers with the version they asked for (or `2025-11-25`), and `ping`, `tools/list` and `tools/call` work as usual. A request whose `_meta` names any other version gets `-32022` (unsupported protocol version) listing `2026-07-28`. `server/discover` and `tools/list` results may be cached for `cacheTtlMs` (default 300000) by any cache, since the tool list doesn't depend on the caller. There are no sessions, batches or server-to-client streams.

Use the `x-mcp` extension in the OpenAPI document to choose which operations become tools and to adjust them:

```yaml
x-mcp: false # root: hide every operation unless a path or operation opts in
paths:
  /users/{userId}:
    x-mcp: true # path item: applies to all its operations
    get:
      operationId: getUser
      x-mcp: # operation: a boolean, or an object that overrides the tool
        name: get_user # tool name (1-128 of A-Z a-z 0-9 _ - .)
        title: Get a user
        description: Look up a user by ID. Prefer this over listUsers when you know the ID.
        annotations: { readOnlyHint: true, openWorldHint: false } # merged over the method-derived hints
    delete:
      operationId: deleteUser
      x-mcp: false
```

A boolean works at the root, on a path item, or on an operation, and the most specific one wins; without any, every operation gets a tool. The object form goes on operations, and its optional `enabled` acts like the boolean (without it, the operation inherits from its path or the root). An x-mcp `description` replaces the generated one exactly as written, and `name` also renames the operation in discovery mode and in the `tools` allowlist. A root `x-mcp` object is ignored, because Redocly uses that for documenting MCP servers; any other non-boolean root value is an error. Tool names stay unique: a clash gets a `_2`, `_3` suffix and a `name.collision` warning. Malformed values are reported as `invalid.mcpExtension` errors, and unknown keys as `unsupported.mcpExtension` warnings.

By default the server lists one tool per operation, and every tool's schema goes into the model's context. For an API with hundreds of operations, that is hundreds of kilobytes before the model does anything. For large APIs, `mode: "discovery"` lists three tools instead and lets the model find what it needs:

- `search_operations({ query?, limit? })` returns matching operation names, methods, paths and summaries, ranked by matches in the operation name, path, tags, method and description ("create invoice" finds `POST /invoices`). It returns up to `limit` results (default 20, max 100), plus `total`, the number of matching operations. An empty query matches every operation.
- `describe_operation({ name })` returns the operation's description, hints, input JSON Schema and, when documented, its output JSON Schema.
- `call_operation({ name, arguments })` validates the arguments against that schema and calls the API, exactly like the operation's own tool would.

The `tools` allowlist applies in both modes. Discovery mode also sends default `instructions` in `server/discover` that explain the three tools, unless you pass your own.

Pass `includeMcpWorker: true` (or `--include-mcp-worker`) to also emit `api/mcp-worker.ts`, a Cloudflare Workers entry point that serves the MCP server at `/mcp`. It reads these bindings:

| Binding | Purpose |
| --- | --- |
| `API_BASE_URL` | Upstream API base URL (default: the document's server URL). |
| `API_TOKEN` | Bearer token sent to the upstream API. Requires `MCP_AUTH_TOKEN`; without it the worker answers `500` rather than let anonymous callers use the token. |
| `MCP_AUTH_TOKEN` | If set, callers must send `Authorization: Bearer <MCP_AUTH_TOKEN>`. |
| `MCP_ALLOWED_ORIGINS` | Comma-separated browser origins to allow. |
| `MCP_TOOL_MODE` | `discovery` to serve the three discovery tools instead of one tool per operation. |
| `MCP_AUTHORIZATION_SERVER` | OAuth issuer URL for clients that sign in with OAuth. See below. |

If neither token is set, the caller's own bearer token is forwarded to the API, so each user brings their own credentials. As with the generated client, `bearerToken` (and so `API_TOKEN` or a forwarded caller token) is sent only to operations that declare `security`; set other credentials through `headers`. To deploy:

```jsonc
// wrangler.jsonc
{ "name": "my-api-mcp", "main": "api/mcp-worker.ts", "compatibility_date": "2026-12-01", "vars": { "API_BASE_URL": "https://api.example.com" } }
```

```sh
npm install zod
npx wrangler secret put API_TOKEN
npx wrangler secret put MCP_AUTH_TOKEN
npx wrangler deploy
claude mcp add --transport http my-api https://my-api-mcp.<account>.workers.dev/mcp --header "Authorization: Bearer <MCP_AUTH_TOKEN>"
```

With `MCP_AUTHORIZATION_SERVER` set, the worker is an OAuth protected resource (RFC 9728) for an authorization server you run: it serves `/.well-known/oauth-protected-resource` (and `…/mcp`) naming that issuer, answers a request without a bearer token with `401` and `WWW-Authenticate: Bearer resource_metadata="…"`, and forwards the caller's token. When the API answers `401` to a tool call, the worker answers `401` with `error="invalid_token"` instead of a tool error, so the client signs in again. The authorization server must issue tokens the API accepts; the worker validates none itself. It forwards only the caller's own token, so it answers `500` if `API_TOKEN` or `MCP_AUTH_TOKEN` is also set.

Pass `outputMode: "singleFile"` (or `--single-file` on the CLI) to combine these into one `schemas.ts` file instead.

Exact output depends on the OpenAPI document and selected options. Component names, reusable components, paths, and operations are sorted for deterministic generation.

## Options


| Option | Default |
| --- | --- |
| `outputMode` | `"multiFile"` |
| `outputFileName` | `"schemas.ts"` (used only when `outputMode` is `"singleFile"`) |
| `schemaNamePrefix` | `""` |
| `schemaNameSuffix` | `"Schema"` |
| `operationNamePrefix` | `""` |
| `operationNameSuffix` | `"Operation"` |
| `includeInferredTypes` | `true` |
| `includeRouteMap` | `true` |
| `includeClient` | `false` |
| `includeServer` | `false` (requires `includeRouteMap`) |
| `includeMcp` | `false` (implies `includeClient`) |
| `includeMcpWorker` | `false` (implies `includeMcp`) |
| `includeOperationTypes` | `true` |
| `includeSecurityValidators` | `true` |
| `includeDocumentMetadata` | `true` |
| `strictObjects` | `false` |
| `mediaTypes` | `["application/json"]` |
| `includeDeprecated` | `true` |
| `onUnsupported` | `"warn"` |
| `customFormats` | `{}` — registers `format` names against a `{ module, import }` pair; see [Custom string formats](#custom-string-formats). |

## Custom string formats

Built-in `format` support covers:

- Exact, using a dedicated Zod validator: `email`, `uuid`, `uri`/`url`, `date-time`, `date`, `time`, `duration`, `hostname`, `ipv4`, `ipv6`, `byte` (base64).
- Best-effort, using a generated regex via `z.stringFormat(...)` since Zod has no dedicated validator for these: `idn-hostname`, `idn-email`, `uri-reference`, `iri`, `iri-reference`, `uri-template`, `json-pointer`, `relative-json-pointer`. These approximate the JSON Schema grammar rather than fully implementing it (e.g. IDNA punycode rules aren't enforced).
- `regex`: validated as "is this string a syntactically valid regular expression", not matched against a pattern.
- No-op pass-through (accepted as any string, no extra validation): `password`, `binary`.
- Numeric formats on `integer`/`number` schemas: `int32` → `z.int32()`, `float` → `z.float32()`, `double` → `z.float64()`. `int64` intentionally stays mapped to `z.int()` (a safe-integer check) rather than Zod's bigint-based `z.int64()`, since JSON payloads only ever contain a `number` literal and switching would break parsing of ordinary JSON integers; full 64-bit precision is a known limitation.

Any other `format` value is diagnosed as `unsupported.format` and falls back to `z.string()`. Register a format name against a function you own to have the generator emit a call to it instead:

```ts
convertOpenApiToZod(document, {
  customFormats: {
    "phone-number": { module: "../../utils/phone.js", import: "phoneNumberFormat" },
  },
});
```

```
--custom-format phone-number=../../utils/phone.js#phoneNumberFormat
```

`module` is emitted verbatim as an import specifier — it is not resolved, loaded, or type-checked by this package. In the spec:

```yaml
phone:
  type: string
  format: phone-number
  x-trim: true
```

produces:

```ts
z.string().trim().transform((value, ctx) => phoneNumberFormat(value, ctx))
```

The registered function owns validation and normalization: `(value: string, ctx: z.core.$RefinementCtx) => string`. On invalid input, call `ctx.addIssue(...)` (the return value is only used on the success path); on valid input, return the normalized value. A generic `x-format-options` vendor extension passes a per-field, JSON-safe object as a third argument:

```yaml
domainName:
  type: string
  format: domain-name
  x-format-options: { rejectSubdomains: true }
```

```ts
z.string().transform((value, ctx) => domainNameFormat(value, ctx, { "rejectSubdomains": true }))
```

## Support Matrix

Support levels:

| Level | Meaning |
| --- | --- |
| exact | Generated validators preserve the OpenAPI semantics closely enough for application boundary validation. |
| helper-backed | Generated validators use local helper code for behavior Zod does not provide directly. |
| metadata-only | The field is preserved in generated metadata but does not affect validation. |
| unsupported | The field is diagnosed and ignored, or replaced with `z.unknown()` when a validator is required. |

OpenAPI document surfaces:

| Surface | Support | Notes |
| --- | --- | --- |
| OpenAPI 3.0.x and 3.1.x documents | exact | `openapi` must start with `3.0.` or `3.1.`. |
| `components.schemas` | exact/helper-backed | Generates named Zod schema exports and inferred types. |
| Local schema `$ref` | exact | Local component refs are resolved to generated symbols. |
| External `$ref` | unsupported | No filesystem or network reference loading. |
| `paths` and operations | exact | Generates operation exports and optional aggregate `routes`. |
| Path/query/header/cookie parameters | exact | Validators expect already-parsed values. |
| Non-default parameter serialization | metadata-only/unsupported | Metadata may be preserved; raw wire parsing is not generated. |
| Request bodies and responses | exact | Selected media types default to `application/json`. |
| Reusable parameters, request bodies, responses, and headers | exact | Generates reusable validators where representable. |
| Security schemes | exact/metadata-only | Credential shape validators are generated; authorization is not implemented. |
| `info`, `servers`, `tags`, `externalDocs` | metadata-only | Emitted under document metadata when enabled. |
| Deprecated operations/components | exact | Included by default; can be skipped with `includeDeprecated: false`. |
| Outbound client SDK (`includeClient`) | exact/metadata-only | Opt-in `api/client.ts`; only `application/json` request/response bodies are serialized/parsed automatically. |
| Server stub (`includeServer`) | exact/metadata-only | Opt-in `api/server.ts`; dispatches through `getRoute`, JSON bodies only; examples are synthesized best-effort where the document has none. |
| MCP server (`includeMcp`, `includeMcpWorker`) | exact/metadata-only | Opt-in `api/mcp.ts` and `api/mcp-worker.ts`; one tool per operation with flat arguments and documented output schemas, calls go through the generated client (JSON bodies only); MCP `2026-07-28`, plus the 2025 revisions without sessions, over stateless Streamable HTTP. |

JSON Schema and OpenAPI schema keywords:

| Keyword or feature | Support | Notes |
| --- | --- | --- |
| `type`, primitive strings, numbers, integers, booleans, arrays, objects | exact | Uses Zod primitives and object/array validators. |
| OpenAPI 3.0 `nullable` | exact | Emits nullable schemas. |
| OpenAPI 3.1 type arrays including `null` | exact | Emits nullable or union schemas where representable. |
| `enum`, `const` | exact | Literal-safe values are emitted deterministically. |
| `default` | exact/warning | Defaults are emitted when literal-safe and compatible enough to trust. |
| `format` for common strings | exact/unsupported | Known formats use Zod helpers; unknown formats are diagnosed. |
| `format` registered via `customFormats` | helper-backed | Emits a call to a consumer-supplied function; consumer owns validation/normalization and any runtime dependency. |
| String, number, array, and object bounds | exact | Uses native Zod checks where available. |
| `allOf`, `anyOf`, `oneOf` | exact/helper-backed | Uses intersections, unions, object merging, or exact-one helper depending on shape. |
| Recursive schemas | exact | Uses cycle handling where needed. |
| `propertyNames`, `patternProperties` | helper-backed | Uses generated refinements. |
| `contains`, `minContains`, `maxContains` | helper-backed | Uses generated refinements. |
| `if`, `then`, `else` | helper-backed | Supported for independently representable branches. |
| `dependentRequired`, `dependentSchemas` | helper-backed | Uses generated object refinements. |
| `unevaluatedProperties`, `unevaluatedItems` | unsupported | Requires full JSON Schema evaluation state. |
| Complex discriminator mappings | unsupported | Diagnosed when behavior cannot be represented safely. |

This package is a converter, not a complete OpenAPI validator or HTTP parser. Generated request validators operate on parsed JavaScript values, not raw query strings, path strings, headers, or cookies.

## Release Process

Releases follow semantic versioning and are recorded in `CHANGELOG.md`.

1. Update generated behavior, tests, and documentation.
2. Move relevant `CHANGELOG.md` entries from `Unreleased` to the target version.
3. Update `package.json` version.
4. Run `bun run build`, `bun test`, and `bun run pack:dry-run`.
5. Publish with provenance from the release workflow, or manually with equivalent npm provenance settings.

