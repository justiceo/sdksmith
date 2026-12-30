# Multi-language plan

Dec 30, 2026 · @Justice

**Status** — Proposed. Nothing is built.

Generate clients and servers for JavaScript, Python, Go and Rust from the same document, with the checks each language does natively. The MCP server and `sdksmith test` are not repeated: both already work with a backend in any language.

## Where it stands

- **No model between document and output.** `convertSchema` returns Zod source text, and a type exists only as `z.infer`. Operations are object literals of Zod expressions, which the client and server read their types from. About 7,000 of the 22,000 lines in `src` are written this way.
- **The runtimes are TypeScript**, about 1,600 lines emitted into the output: client, router, server and streams.
- **The rest reads the document alone:** join, overlays, filters, lint, diff, examples, stream formats, input plans, and all of `sdksmith test`.

## Reused as it is

- **MCP.** The generated MCP server calls the API over HTTP, so it fronts any backend. So do its OAuth server and the Workers entry.
- **`sdksmith test`.** It starts any `startCmd`, checks responses against the document with Ajv, and hands `storage` over in environment variables. Two things in it need Node or Bun:
  - `--recording` and `outboundThrottle` load a preload into the server. Other languages need a proxy (step 7).
  - `test.operations` and `runTests({ fetch })` use generated Zod schemas and a handler in the runner's process. Ajv is the default, so only `x-validations` goes unchecked.
- **Lint, diff, join, overlays, bundle and the operation filters.**

## What to build

### JavaScript

The same output, compiled: `.js` and `.d.ts` in place of `.ts`.

- The generated code has no enums, namespaces or parameter properties, so types strip cleanly. Imports gain `.js`, which plain Node needs.
- `.d.ts` files need the TypeScript compiler, since every type is inferred. `typescript` becomes an optional peer, as Ajv is.
- It also lets `test.operations` run on Node without a loader.

### A model

The document resolved into named types and operations. Python, Go and Rust emit from it.

- **Types:** scalar with format and bounds, enum, literal, list, tuple, map, object, union, reference, unknown.
- **Names for inline schemas.** Zod inlines them; a struct needs a name (`CreateOrderBody`, `ListPetsItem`). They must stay the same when the document grows. This is the hardest part to get right.
- **Names per language.** `get_user` and `user_id` in Python and Rust, `GetUser` and `UserID` in Go, each with its wire name. Two names that become one get a suffix, as `uniqueName` gives now.
- **Required and nullable kept apart,** `allOf` of objects merged into one, discriminator mappings resolved, and the references that close a cycle marked, since Rust boxes them.
- **Operations.** `readApiDocument` moves out of `src/testing/` and gains serialization, media types, streams, security and the input plan. The runner and the targets share it.
- **Keywords no type expresses** stay on the type, unchecked: `if`/`then`/`else`, `not`, `patternProperties`, `propertyNames`, `dependentRequired`, `dependentSchemas`, `contains`, `unevaluatedProperties`, a `oneOf` whose branches overlap, and `x-validations`. A target warns `unsupported.keyword` for each it skips.
- **The Zod emitter does not move onto it.** Its fixtures must stay byte for byte, and it knows things only Zod needs. The two share the decisions that must agree: `normalizeType`, `areBranchesProvablyDisjoint`, the discriminator mapping, `schemaHasDefault` and `findCycleEdges`.

### Each language

| | Python | Go | Rust |
| --- | --- | --- | --- |
| Models | Pydantic 2 | structs, `encoding/json` | serde |
| Checks | `Field` constraints | a generated `Validate() error` | a generated `validate()` |
| Client | httpx | `net/http` | reqwest |
| Server | an ASGI app | an `http.Handler` | an axum `Router` |
| Handlers | async functions by operation name | an interface, one method per operation | a trait, one async method per operation |
| A failed call | raises `ApiError`, or returns a result | `(T, error)` | `Result<T, Error<E>>` |
| Depends on | pydantic, httpx | nothing | serde, reqwest, axum, tokio, regex |

Client and server do what the TypeScript ones do:

- **Client:** base URL, headers, a bearer token or its provider, parameter styles, cookies, JSON bodies, responses matched by status, `NXX` and `default`, a typed error for documented failures, request and response hooks, retries, cancellation, streams (SSE, JSON Lines, JSON sequences), a transport that can be replaced, and the index for coding agents (`client.md`).
- **Server:** routing, coercion of parameters, JSON and form bodies, the flat input, `security` through verifiers (`skip`, `accept`, `reject`, scopes, `WWW-Authenticate`), the principal, hooks, `501` for a missing handler, response checks, streams, webhooks, and examples with `inject` and `mock`.

What each language makes hard:

- **Python:** little. Pydantic's default pattern engine has no lookaround; `regex_engine="python-re"` has.
- **Go:** a union is a struct with one pointer per branch and JSON methods of its own. A field both optional and nullable needs a `Nullable[T]`. RE2 has no lookaround or backreferences, so such a `pattern` is unchecked, with a warning.
- **Rust:** ownership in handlers, `Box` on cycles, `Option<Option<T>>`, keywords as field names, an error enum per operation, and builds that take minutes. The `regex` crate has Go's limits.

The runtime is emitted into the output, as today. Nothing is published to PyPI, crates.io or a Go module, so a generator and its runtime are never of different versions.

### Tests

- **Servers:** generate one from `petstore`, `operations` and `secured`, start it with `mock` and verifiers that accept one fixed credential, and run `sdksmith test --negative-tests` against it. One suite for every language.
- **Clients:** a generated driver calls each operation with its example against the TypeScript server in `mock`, which refuses a request that is built wrong.
- **Compiling:** every fixture and the 16 specs in `examples/` must type-check in each language. One snapshot per language, of `petstore`.
- A language without its toolchain is skipped locally, as a database without a URL is. CI installs all three.

## Suggested order

1. **JavaScript output.** Small, and independent of the rest.
2. **The model, with Python models as its first output.** Settle the inline names on the specs in `examples/`. Emit Go structs once before building on it, to check that the model serves a static language.
3. **Python client.**
4. **Python server.**
5. **Go:** models, client, server.
6. **Rust:** models, client, server.
7. **Recording and throttling through a proxy,** for servers that are not Node or Bun. The runner sets `HTTP_PROXY` and `HTTPS_PROXY`. HTTPS needs a certificate authority made for the run, which the server must trust.
8. **Ready-made verifiers** per language: API key, basic, signed cookie, Standard Webhooks and JWT. Python and Go have all but the JWT in their standard libraries. In Rust nearly every one needs a crate.

## Size

Estimates, in lines of source without tests. `src` has 22,000 today.

| Step | Lines |
| --- | --- |
| JavaScript | 150 |
| Model, options, CLI | 1,500 |
| Python | 2,500 |
| Go | 3,500 |
| Rust | 4,000 |
| Proxy | 600 |
| Verifiers | 300 per language |

Roughly half of each language is its emitter, in TypeScript, and half its runtime, in that language.

## Left out

- **MCP and the test runner in other languages.** One of each is enough.
- **Full keyword parity.** The keywords listed under the model are warned about, not enforced. `sdksmith test` still checks a server's responses against all of them.
- **`x-validations`.** CEL exists for all three languages. Add it to one when asked.
- **The Zod emitter on the model.** Possible once three targets have shaped it.
- **`clientValidation: "none"`, `pureAnnotations` and single-file output.** They are about bundle size.
- **Custom formats.** They name a TypeScript module, and each target would need its own. Until then an unknown `format` is a warning there.
- **A binary without Node.** Python, Go and Rust users run `npx sdksmith`, and `sdksmith.config.json` needs no JavaScript.
- **XML and multipart bodies,** as in TypeScript.

## To decide when its step starts

- **Options:** `targets: [{ language, output, client, server }]` in the config and `--language` on the CLI, beside `convertOpenApiToZod`, which stays.
- **Runtime sources** as real `.py`, `.go` and `.rs` files that their own tools format and lint, embedded as strings at build time, since the library reads no files.
- **Python client:** sync, async, or both.
- **Rust server:** axum, or a bare tower service with fewer dependencies and more code.
- **Go version:** 1.22 has the `ServeMux` patterns the router would use.
