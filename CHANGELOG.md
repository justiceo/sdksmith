# Changelog

All notable changes to this project will be documented in this file.

This project follows semantic versioning. Patch releases contain compatible bug fixes, minor releases add compatible functionality, and major releases may include breaking API or generated-output changes.

## 0.14.1

### Fixed

- Where one security requirement combines schemes, `principal` is the first one that is not `undefined`, in handlers, in hooks and in their types. It was the principal of the first scheme, so a signed-in user listed after a scheme that names nobody, such as a captcha, was lost. Regenerate committed output.

## 0.14.0

### Added

- `--overlay <file>` (or `overlays` in the config) applies Overlay 1.0 to 1.2 documents to the input of every command: generation, `--bundle`, `lint`, `diff` and `test`. `applyOverlay` of the new `sdksmith/overlays` does the same in code. See [Overlays](README.md#overlays).
- New optional peer dependency `json-p3`, only for overlays.
- The generated client takes `retry`, in the config or for one call: it then sends a request again after a `429`, `502`, `503` or `504` or no response, waits as `Retry-After` says, and repeats only what is safe to repeat. An operation that declares an `Idempotency-Key` header gets one key for all its attempts. Without `retry` nothing changes. See [Retries](README.md#retries).
- `api/server-auth.ts` has `verifyWebhook` and `webhookVerifier`, which check a delivery signed as Standard Webhooks says, its timestamp included.
- `includeClientIndex` (`--include-client-index`) emits `api/client.md`: one line for each function of the client, for a coding agent to find and call. See [An index of the client for coding agents](README.md#an-index-of-the-client-for-coding-agents).
- Operation metadata has `idempotencyKey: true` for an operation that declares an `Idempotency-Key` header.

### Fixed

- A call of a client whose config leaves `throwOnError` out is typed as a `ClientResult` again. It was typed as the data or a `ClientResult`, so `result.success` did not compile.

## 0.13.0

### Added

- `includeServerAuth` (`--include-server-auth`) emits `api/server-auth.ts`: verifiers for API keys, basic credentials, signed cookies and JWTs, and the functions they are made of. See [Ready-made verifiers](README.md#ready-made-verifiers).
- `sdksmith test --negative-tests` also sends each operation that requires credentials without them, with made-up ones, and with those of an auth hook's `insufficientScope` variant, and expects `401` or `403`. `negativeTests: { auth: false }` turns this off.
- Handlers and hooks of the generated server get `principal`: whom the request was authenticated as, whichever scheme accepted it. `auth` still has the principals by scheme.
- `server.inject()` takes headers and cookies that the operation doesn't declare, for credentials.
- `createServer` warns when an operation that requires credentials is registered with `route` and no `security` option enforces it. `security: false` says that something else does.

### Changed

- `WWW-Authenticate` is now sent with `reject(401)`, unless the verifier sets its own. It says `error="invalid_token"` for a bearer token, and `error="insufficient_scope"` with the scopes on the `403` for a missing scope. Basic challenges have the `realm` they require.
- Principals are `unknown`, and no longer `any`, in handlers typed as `ServerHandlers<App>`. Write `ServerHandlers<App, typeof security>` to have them typed.
- Invalid requests of `--negative-tests` no longer expect a documented `401` or `403`, since they carry valid credentials.
- A test run whose only passing cases are negative ones fails when others were skipped for want of an example or credentials.

## 0.12.0

### Added

- `test.storage` gives the server under test temporary databases: PostgreSQL, MySQL, SQLite, D1, MongoDB, DynamoDB and Redis. Each starts from the rows of a YAML file, and a full run fails when its final data differs from another one, which is recorded on the first run. See [Stored data](README.md#stored-data).
- `sdksmith test --trace-storage` tells which case made each difference.
- New optional peer dependencies `pg`, `mysql2` and `mongodb`, each only for a storage of its type.

### Fixed

These mistakes in a test setup were ignored, and could end in a pass. They now fail the run:

- A `setup` case that cannot run for want of an example, a hook or credentials. The cases after it do not run.
- `buildCmd` without `startCmd`.
- A `testDir` that does not exist.
- A suite whose `setup`, `tests` or `teardown` is spelled with other capitals, such as `setUp`, or is not a list.

## 0.11.0

Spectest is now part of sdksmith. See [Testing an API](README.md#testing-an-api), and its last section to move a Spectest project.

### Added

- `sdksmith test` sends requests made from the document's examples and links, and from `*.spectest.*` suites, and checks the responses. It lists cases, writes them as a suite to edit, adds invalid requests, reports operation coverage and starts the server under test.
- `sdksmith/testing` with `runTests` and `planTests`, which can test a `fetch` handler in the same process and check responses with generated Zod schemas. `sdksmith/testing/helpers` has the helpers for suites.
- `sdksmith/recordings` with `recordedFetch` and `useHttpRecordings`. `--recording` does the same for the outbound requests of the server under test. Spectest's cassettes can be replayed.
- A `test` option in the config file.

### Changed

- New optional peer dependencies: `ajv` and `ajv-formats` to check responses against the document's JSON Schemas, and `@mswjs/interceptors` to record or throttle a program's requests. Generating code needs none of them.

## 0.10.2

### Fixed

- Regenerate public bundles with `--exclude-internal`. Internal callback operations, parameters and chains of references to internal path items are now filtered out.
- Resolve deep references in headers such as `x-rate`. Preserve component references under schema properties named `content`.
- Let non-objects pass untyped `required` checks. Apply defaults to omitted object fields with `unevaluatedProperties: false`.
- Preserve discriminated union branches in MCP tool schemas and prefer the raw URL for JSON query strings when a framework also provides parsed keys.
- Use integer arithmetic in CEL for pattern properties and active conditional and dependent schemas.
- Reject unexpected stream content types even without client validation. Handle implicit SSE message events and JSON data in simple `allOf` fragments. Reject non-string SSE data without `contentSchema` to prevent silent corruption.
- When an operation offers both streaming and buffered responses, match the most specific configured media type and validate buffered data against its schema.

## 0.10.1

This was the first release after 0.9.0. The 0.10.0 development version was never published.

### Breaking changes

- Regenerate validators. Composition siblings, overlapping `oneOf` numbers, undeclared required keys, `not`, boolean schemas and conditional branches now reject previously accepted inputs.
- Local anchors, `$defs` and deep schema pointers now resolve to named validators, including recursive targets.
- Tuple prefix positions beyond `minItems` are optional. Bounded tuples with `items: false` compile and forbid extra elements.
- `LintOperation.method` widened to `string` to support custom methods. Discriminator dispatch rejects missing and unrecognized tags unless a default mapping applies.

### Fixed

- Composition checks preserve transformed fields and allow sibling keys in strict-mode predicates.
- Mixed SSE streams decode JSON by event name. MCP skips stream-only successes even with a documented default JSON error.

### Added

- Named enums with descriptions, public generation with `--exclude-internal`, schema tags, metadata keywords, logo and MCP icons.
- Typed webhook schemas and `parseWebhook`, local path item references in generation, lint and diff, and validation of static `unevaluatedProperties: false` constraints.
- OpenAPI 3.2 QUERY, custom operations, whole query strings, reusable media, tag hierarchies, server names, `$self` and OAuth device metadata.
- Discriminator dispatch with `defaultMapping` and field errors from the selected branch.
- Typed streaming responses for SSE, JSON Lines and JSON sequences. Clients validate incrementally and cancel on early return. MCP warns and skips stream-only operations.
- Optional CEL evaluation for `x-validations`, including custom issue messages and paths, schema-aware integer conversion and constraint diffs. Install `@marcbachmann/cel-js@8` when using these rules.

## 0.9.0

Breaking:

- Single-file output no longer declares a type twice when a component is named like an operation's request alias; the alias becomes `<Operation>OperationRequest`.
- Fix: path, query, header and cookie values are read as the type their schema declares. Before, any text that looked like a number or boolean became one, so `?q=123` failed a string parameter, and a single value failed an array parameter. Numeric path parameters now work. Regenerate committed output.
- Server: `onError` gets the hook context (`app`, `operation`, the request) instead of the operation, and also gets errors thrown by the context factory before a route matched. `formatError` gets the same context as its second argument.
- Fix: a parameter with a default is no longer typed as possibly `undefined`.

Added:

- Server: `onMatch`, between matching and authentication; `bodyBytes` beside `rawBody`; and `fetch(request, bindings)`, which passes the host's bindings to the `context` factory.
- `includeServerExamples: false` (`--no-server-examples`) leaves the example requests and responses out of the server.
- A directory as `--input`, joined into one document, and `--bundle` to write it as JSON (`joinOpenApiDocuments`, `JoinError`).
- `sdksmith.config.*` files and `defineConfig`; `--config` names one, `--no-config` ignores it.
- `sdksmith lint`, with configurable and custom rules (`lintOpenApiDocument`).
- `sdksmith diff`, which fails on breaking changes (`diffOpenApiDocuments`).

## 0.8.0

Added:

- MCP: several servers from one document. An operation's `x-mcp` object takes `servers`, a list of names; its tool is on those servers only, and every tool without `servers` is on every server, including the default one, `mcp`. Naming servers opts the operation in, as `enabled: true` would. `createMcpServer({ server })` picks one (`mcpServers` lists them), and a named server reports itself as `<title> (<name>)`. The Workers entry serves each server at `/<name>` (the default stays at `/mcp`), with its protected-resource metadata at `/.well-known/oauth-protected-resource/<name>` and its own `WWW-Authenticate` challenge. Regenerate committed MCP output: `mcpCreate` now takes the server list.

## 0.7.0

Breaking:

- Fix: the generated client reported any response whose body matched its schema as `success: true`, including documented 4xx and 5xx responses, and typed their body as the 2xx data. Now only a 2xx response whose body passes is a success. A documented error response is `{ success: false, data, error }`, with the parsed body in `error`, typed from the operation's non-2xx responses.
- Generated constants are wrapped in `/* @__PURE__ */ (() => (...))()` so bundlers can drop unused schemas and operations (one client function from a 126-operation API went from 97 KB to 72 KB gzipped). `pureAnnotations: false` (`--no-pure`) restores plain constants. Regenerate committed output.
- OpenAPI `description`s are emitted as `.describe(...)`, so they reach MCP tool schemas and `z.toJSONSchema` (on one 40-tool API, `tools/list` grew from 97 KB to 162 KB). `includeDescriptions: false` (`--no-descriptions`) leaves them out.

Added:

- Server: `createServer({ security, handlers, context, refine, formatError, onRequest, beforeHandler, onResponse })`. With verifiers per security scheme, every operation's `security` is enforced: alternatives in order, all schemes in one must accept, `skip()`/`accept(principal, scopes)`/`reject(status)` verdicts, a `403` for a missing scope and a `401` with a challenge when nothing authenticates. Authentication runs before validation. A scheme without a verifier, or (with `handlers`) an operation without a handler, is a compile error and makes `createServer` throw. Handlers get the flat input and `ctx.auth`, typed from the operation's own security, and `ctx.app`. `getRoute` is split into `findRoute` and `parseRoute`.
- Server: `validateResponses: "report"` (with `onResponseIssues`) serves mismatching replies; replies that pass are served as parsed. Form (`application/x-www-form-urlencoded`) bodies are parsed, verifiers and handlers get `rawBody`, and `handle()` accepts `rawBody` beside a pre-parsed body. Operations with several request media types now pick the body schema by content type, where they used to fail.
- Client: `credentials`, `onRequest` and `onResponse` hooks that receive the operation, and `throwOnError`, which returns the data and throws a `ClientError`.
- Client: `clientValidation: "none"` (`--client-validation none`) emits a client that imports the operations module for types only and validates nothing (1.7 KB gzipped for one function).
- `includeMcpOauth` (`--include-mcp-oauth`) emits `api/mcp-oauth.ts`, an OAuth 2.1 authorization server for MCP clients (PKCE S256, single-use hashed codes, stateless dynamic registration, a built-in list of claude.ai, ChatGPT, Gemini and Antigravity clients). It issues whatever token the app's `issueToken` returns.
- `XInput` per operation: path parameters, query and body merged, with colliding parameter names prefixed (`path_id`, `query_id`).
- `includeTags`, `excludeTags`, `operationIds` and `onlyMcp` (`--include-tag`, `--exclude-tag`, `--operation`, `--only-mcp`) generate part of an API and drop the components nothing kept reaches.
- OpenAPI 3.2 documents are accepted, with the 3.1 dialect; the `query` method, `additionalOperations` and `itemSchema` are skipped with a warning.

Fixed:

- OpenAPI 3.1 keywords beside `$ref` apply: `description`, `default`, constraints (as `.check(...)`) and `properties`/`required` (merged with the target). In 3.0 they stay ignored with a warning, and a 3.0 `default` beside `$ref` no longer makes the property silently required.
- `strictObjects` no longer makes an object with an explicit `additionalProperties: true` strict.
- Response `links` no longer warn.

## 0.6.0

- The generated MCP server also serves clients of the 2025 revisions (`2025-11-25`, `2025-06-18`, `2025-03-26`), such as ChatGPT and the Antigravity app, which open with `initialize`. It answers `initialize` with the requested version (or `2025-11-25`), keeps no sessions, and serves `ping`, `tools/list` and `tools/call`. Their requests skip the `Mcp-Method` and `Mcp-Name` header checks, which those revisions don't send; an `MCP-Protocol-Version` header they send must name a known version. Previously these clients got `-32022`.
- The generated Workers entry point reads `MCP_AUTHORIZATION_SERVER`, an OAuth issuer URL. When set, it serves protected-resource metadata (RFC 9728) at `/.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/mcp`, answers a request without a bearer token with a `401` challenge naming that metadata, and turns an upstream `401` into an HTTP `401` with `error="invalid_token"`, so OAuth clients such as claude.ai connectors and ChatGPT can sign in and re-link. It forwards only the caller's token, so it answers `500` if `API_TOKEN` or `MCP_AUTH_TOKEN` is also set.

## 0.5.1

- Fix: OpenAPI 3.0 `nullable: true` was silently dropped on schemas that use `allOf`, `anyOf`, `oneOf`, `const` or `enum`, so validators rejected `null` (and `default: null` beside them emitted code that did not compile). These now emit `.nullable()`, matching how specs such as Stripe use `nullable: true, anyOf: [{ $ref }]`. Regenerate committed output to pick this up.

## 0.5.0

- Add an opt-in generated MCP server for Model Context Protocol `2026-07-28` (the stateless revision, and the only one it speaks): `includeMcp: true` (or `--include-mcp`) emits `api/mcp.ts` (or appends to `schemas.ts` in single-file mode) with `createMcpServer()`. Each operation becomes a tool with flat arguments named after its OpenAPI parameters plus `body` (names used in two locations, or a parameter named `body`, get a location prefix such as `query_id`), hints derived from the HTTP method, and, when every documented 2xx response has a JSON schema, an `outputSchema` with results returned as `structuredContent`. Calls are validated against the operation's Zod schemas and sent through the generated client, which is emitted too; undeclared arguments are dropped, the operator's headers and cookies win over arguments, empty, `.` and `..` path parameters are rejected, and 2xx responses that are undocumented or break their schema are tool errors. The server answers `server/discover`, `tools/list` and `tools/call`, requires the protocol version and client capabilities in every request's `_meta`, adds `resultType` and the server's identity to every result, and marks list results cacheable (`cacheTtlMs`, default 300000). `handle(message)` serves any transport; `fetch(request)` serves Streamable HTTP, checking the `MCP-Protocol-Version`, `Mcp-Method` and `Mcp-Name` headers against the body, with an optional tool allowlist, an `Origin` check, and CORS headers and preflight answers for allowed origins. Clients of earlier revisions, including their `initialize`, get an unsupported-version error that lists `2026-07-28`. Bodies are sent as the operation's first configured JSON media type (`application/json` or `+json` in `mediaTypes`); without one, a required body or a `POST`/`PUT`/`PATCH` means no tool, and an optional body on another method is left out of the tool (warning `unsupported.mcpRequestBody`).
- `includeMcpWorker: true` (or `--include-mcp-worker`) also emits `api/mcp-worker.ts`, a Cloudflare Workers entry point serving `/mcp`, with optional bearer-token auth and configurable upstream credentials (`API_TOKEN` requires `MCP_AUTH_TOKEN`).
- For large APIs, `createMcpServer({ mode: "discovery" })` (or `MCP_TOOL_MODE=discovery` in the Workers entry point) lists three tools instead of one per operation: `search_operations` ranks operations by keyword, with plural and HTTP-verb matching; `describe_operation` returns an operation's input and output schemas; `call_operation` validates the arguments and calls the operation. The `tools` allowlist still applies.
- Support the `x-mcp` OpenAPI extension. `true`/`false` at the root, on a path item, or on an operation includes or excludes operations; the most specific one wins. On an operation, an object `{ enabled?, name?, title?, description?, annotations? }` overrides the tool's name, title and description, and merges hints (including `openWorldHint`) over the ones derived from the method. A root-level object is ignored, since Redocly uses it to document MCP servers. Clashing tool names get numeric suffixes. Malformed values report `invalid.mcpExtension`; unknown keys report `unsupported.mcpExtension`.

## 0.4.0

- **Breaking:** rename the project to **sdksmith**. The npm package is now `sdksmith` (was `@justiceo/openapi-zod`) and the CLI bin is now `sdksmith` (was `openapi-zod`). Generated runtime helpers are renamed from `__openapiZod*` to `__sdksmith*` (e.g. `__sdksmithStableJson`), and the route helper's placeholder base URL is now `http://sdksmith.local`; regenerate committed output after upgrading.
- Add an opt-in generated server stub: `includeServer: true` (or `--include-server` on the CLI) emits `api/server.ts` (or appends to `schemas.ts` in single-file mode). `createServer()` exposes `route.<operation>(handler)` for plain handlers (parsed input in, success body or typed `reply(status, body)` out) and `route.<operation>.raw(handler)` for handlers that take the full typed request and return `{ status, body, headers }`. Requests are dispatched through `getRoute` via `server.fetch` (Fetch API) or `server.handle` (framework-agnostic). Operations without a handler answer `501`. For tests, the stub includes `serverExamples` (example requests and responses taken from the document or synthesized from its schemas), `server.inject()` for in-process requests, `mock: true` to serve example responses, and `validateResponses: true` to check replies at runtime. Requires `includeRouteMap`.

## 0.3.1

- Rename the published package to `@justiceo/openapi-zod` (the unscoped `openapi-zod` name on npm belongs to an unrelated, unmaintained package). The CLI bin name is unchanged (`openapi-zod`).
- Fix: multi-file output emitted `.js`-suffixed relative imports (`./schema.js`, `./operations.js`) between generated files. This resolves fine under `moduleResolution: NodeNext` but breaks bundler-mode consumers (`moduleResolution: bundler`, used by tsc/bun and by Next.js/Turbopack), which fail with "Module not found" since no `.js` file actually exists alongside the `.ts` output. Imports are now extensionless.
- Fix: `ClientResponseData<Responses>` (used by the generated client SDK) unioned the response body of every status code, so a successful `ClientResult`'s `data` was typed as `SuccessBody | ErrorBody`. It's now narrowed to 2xx responses only.

## 0.3.0

- Add an opt-in generated client SDK: `includeClient: true` (or `--include-client` on the CLI) emits `api/client.ts` (or appends to `schemas.ts` in single-file mode) with typed, per-operation fetch wrapper functions and a bound `createClient()`, built from the already-generated operation metadata. Calls return a discriminated `ClientResult<T>` instead of throwing.
- **Breaking:** move `zod` from `dependencies` to `peerDependencies` (`^4.1.12`). The converter itself never imports `zod` — only generated output does — so consumers should already have it installed; this avoids a duplicate/mismatched `zod` copy in `node_modules`.
- Guard schema conversion against pathologically deep or adversarial input: recursive descent now stops at a maximum nesting depth (emitting a diagnostic instead of crashing), `$ref` graph walks are iterative, and malformed YAML/JSON input files now raise a clear error naming the file.
- Replace per-edge `$ref` cycle detection with a single-pass strongly-connected-components algorithm, reducing cycle detection from roughly O(V·E) to O(V+E) for large component graphs.
- Add a `customFormats` option (and `--custom-format` CLI flag) to register consumer-owned functions against `format` names, with the `x-format-options` vendor extension for per-field parameters.
- Add production-readiness documentation, package metadata, CI, release automation, CLI hardening, support matrix, and expanded fixture coverage.
- Split generated output into `api/schema.ts`, `api/operations.ts`, and `api/router.ts` by default (multi-file mode); pass `outputMode: "singleFile"` or `--single-file` to keep the combined `schemas.ts` output.

## 0.1.0

- Initial converter, library API, CLI, diagnostics, and fixture-based test suite.
