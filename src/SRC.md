# Source Layout

This package keeps its public API small while splitting converter internals by
capability. Most modules emit TypeScript source as strings; the split is about
ownership and testability, not a change in generation strategy.

## Public Entry

- `index.ts`
  - Public package entrypoint.
  - Exports the public option/result types and `convertOpenApiToZod`.
  - Owns high-level orchestration: resolve options, validate document shape,
    build names, convert component schemas, convert reusable components,
    convert operations, insert helper source, and return generated outputs.
  - Keep this file free of detailed OpenAPI or schema conversion logic.

## Internal Modules

- `core.ts`
  - Shared internal types, constants, and simple option/document helpers.
  - Defines converter contexts, resolved options, helper names, schema dialects,
    HTTP methods, reusable component result types, and OpenAPI version helpers.
  - Should stay lightweight and avoid domain conversion logic.

- `schema.ts`
  - Converts OpenAPI/JSON Schema schema objects into Zod expressions.
  - Handles primitive types, objects, arrays, enums, composition, `$ref`, cycles,
    defaults, conditional keywords, and schema diagnostics.
  - Export only schema-level entrypoints needed elsewhere, such as
    `convertSchema`, `findCycleEdges`, and `componentHasCycle`.

- `components.ts`
  - Converts reusable OpenAPI `components` entries and reusable building blocks.
  - Handles parameters, headers, request bodies, responses, security schemes,
    reusable `$ref` resolution, media type selection, and serialization
    diagnostics.
  - Operations import from here when they need parameter/body/response behavior.

- `operations.ts`
  - Converts `paths` and operations into exported operation metadata.
  - Handles operation names, request aggregation, response maps, path parameter
    validation, security requirement validation, OAuth scope checks, and response
    status ordering.

- `route-helper.ts`
  - Contains the generated route matcher/runtime helper source.
  - This is intentionally isolated because it is emitted into generated output,
    not executed by the converter itself.
  - Avoid adding OpenAPI parsing or schema conversion here.

- `server-helper.ts`
  - Contains the generated server stub runtime source (`serverCreate`, handler
    dispatch through the generated `getRoute`, reply/response types, `inject`,
    mock mode, response validation). Like `route-helper.ts`, it is emitted into
    generated output and not executed by the converter.

- `server.ts`
  - Emits the per-document part of `api/server.ts`: the `serverOperations` map,
    `serverExamples`, and `createServer()`.

- `server-auth.ts`
  - Contains the generated `api/server-auth.ts`: verifiers for API keys, basic, cookies and JWTs, on Web Crypto
    alone. A file of its own in both output modes, so its exports can't clash with client function names.

- `mcp-helper.ts`
  - Generated MCP server runtime source for protocol 2026-07-28 (`mcpCreate`: per-request `_meta`
    checks, `server/discover`, Streamable HTTP `fetch` with routing-header checks, flat tool
    arguments mapped back to request parts, input/output schemas via `z.toJSONSchema`, calls
    through the generated `clientRequest`). Emitted into generated output, not executed by the
    converter.

- `client-index.ts`
  - Emits `api/client.md` (`includeClientIndex`): the client's functions, one line each, from the operations
    and the document as written. Types are summarized here and never parsed back, so keep them short.

- `mcp.ts`
  - Emits the per-document part of `api/mcp.ts` (`mcpTools`, `mcpServerInfo`,
    `mcpDefaultBaseUrl`, `createMcpServer()`) and the `api/mcp-worker.ts` Workers entry point.

- `examples.ts`
  - Builds example requests and responses for operations from explicit OpenAPI
    examples, or synthesizes them from schemas. Used by `server.ts`.

- `emit.ts`
  - Shared source-emission toolbox.
  - Owns formatting helpers, literal/object/array expression builders, generated
    helper source, identifier sanitization, name collision handling, property key
    quoting, JSON literals, pointer escaping, regexp emission, and generic guards.
  - Keep domain decisions out of this module.

- `diagnostics.ts`
  - Diagnostic shaping and warning/error policy.
  - Used by converter modules when reporting invalid, ambiguous, or unsupported
    OpenAPI input.

- `loader.ts`
  - Loads OpenAPI YAML/JSON documents from disk, joins a directory of them, and applies the overlays it is
    given.
  - Used by the CLI and tests, not by the core converter API.

- `overlays/`
  - `sdksmith/overlays`: `applyOverlay`, the Overlay Specification's actions on a parsed document.
  - Its JSONPath comes from `json-p3`, an optional peer that is imported only when an overlay is applied.
    Keep it out of every other module.

- `testing/`
  - `sdksmith test`, and the `sdksmith/testing` entry point (`index.ts`).
  - `operations.ts` reads a document as the generator does, `openapi.ts` makes cases from it, and
    `plan.ts` joins them with suites (`suites.ts`), then selects and orders them. Listing,
    scaffolding, running and coverage all work from that one plan.
  - `run.ts` runs a plan: `http.ts` sends, `assertions.ts` checks, `server.ts` manages the server.
  - Cases are plain data. Links, credentials and hooks stay by name until a request is sent, so a
    plan can be printed or written to a file.

- `testing/storage/`
  - The databases of `test.storage`. `index.ts` makes, fills, checks and removes them; one file for each
    kind of database implements the `Database` interface of `database.ts`, and is loaded only when used.
  - `notation.ts` reads and writes placeholders, `data-file.ts` the YAML files. `labels.ts` finds
    generated IDs and times in stored data, and `compare.ts` pairs expected rows with stored ones.
  - A comparison checks placeholders against the stored values. Labelling only decides what is
    recorded and which rows are tried first, so a wrong guess there never fails a run.

- `recordings/`
  - `sdksmith/recordings`: the cassette format, redaction and request interception.
  - `preload.ts` and `testing/throttle-preload.ts` are loaded into the server under test, not imported.

- `cli.ts`
  - Command-line interface.
  - Parses flags, loads documents, calls `convertOpenApiToZod`, writes outputs,
    and reports diagnostics.

## Dependency Direction

Preferred import flow:

- `index.ts` may import any converter module.
- `schema.ts`, `components.ts`, and `operations.ts` may import from `core.ts`,
  `emit.ts`, and `diagnostics.ts`.
- `components.ts` may import `schema.ts`.
- `operations.ts` may import `components.ts`.
- `route-helper.ts` should remain standalone.
- `core.ts` and `emit.ts` should not import feature modules.
- `testing/` may import the shared document modules and `recordings/`. Nothing outside it imports it,
  except for types and the dynamic import in `cli.ts`: generating code must not load the runner.

Avoid circular imports. If a helper is needed by multiple features, put generic
formatting/name/literal behavior in `emit.ts`, and shared types or simple
converter state in `core.ts`.

## Where To Add Things

- New schema keyword support: `schema.ts`.
- New reusable component behavior: `components.ts`.
- New operation/path/request/response metadata behavior: `operations.ts`.
- Changes to generated route matching/runtime validation: `route-helper.ts`.
- Changes to the generated server stub runtime: `server-helper.ts`; example synthesis: `examples.ts`.
- Changes to the generated MCP server runtime: `mcp-helper.ts`; tool metadata and the Workers entry: `mcp.ts`.
- New formatting, naming, literal, or pointer helper: `emit.ts`.
- New public option or result shape: `index.ts` plus shared support in `core.ts`.
- New CLI flag: `cli.ts`, then wire through public options if needed. For `sdksmith test`: `testing/cli.ts`.
- New test option: `TestConfig` in `testing/types.ts`, and its check in `testing/config.ts`.

Generated fixture output should remain byte-for-byte stable unless the change is
intentionally behavioral.
