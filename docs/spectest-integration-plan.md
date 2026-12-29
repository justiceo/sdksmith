# Spectest in sdksmith

**Status** — Implemented in sdksmith 0.11.0, from Spectest 3.2.2 (`6d7af21`). The [README](../README.md#testing-an-api) documents its use and the migration, and [SRC.md](../src/SRC.md) the module layout. This page records the decisions and what is left.

## Outcome

A team can lint, compare, generate and test an API from the same OpenAPI source. The same cases run against a handler in the same process, a server the runner starts, or a deployed API. Suites, `x-spectest`, case IDs and cassettes from Spectest keep working.

## Decisions

**One plan.** Listing, scaffolding, execution and coverage use one plan of cases. Coverage never reads the document again or makes dynamic values twice.

**Cases are data.** Spectest turned links, credentials and log captures into closures while loading, so a scaffold lost them. A case now has `links`, `auth`, `generate` and `captureFromLogs` fields and may name its hooks. The runner applies them when it sends the request. Scaffolds are therefore complete, are YAML, and hold no credentials.

**One selection rule.** `--operation`, `--tag`, `--filter`, `--happy` and focus select cases, then add their dependencies and the setup and teardown of their suites. Exclusions are applied first, so selection never brings an internal or excluded operation back.

**Shared reading, separate meaning.** The planner uses the generator's visibility, reference and filter passes. It does not import the converter, and the converter does not import it. The command loads the runner with a dynamic import, so generating code loads no runner, Ajv or interceptors.

**Validation is explicit.** Responses are checked with generated schemas when `test.operations` is given, and with Ajv otherwise. A missing generated operation is an error, not a fallback. `x-validations` rules that Ajv cannot check are a warning.

**Strict by default.** A case without a status expects a 2xx. A `default` response never makes an error pass. A run in which nothing could run for want of examples or credentials fails. A mistake in `x-spectest` skips the case instead of being ignored.

**Credentials stay with the API.** Auth hooks and cookies apply only to the origin of `baseUrl`. The runner follows redirects itself, and sends another origin none of the case's own headers.

**Processes.** The server runs in its own process group, so Ctrl-C reaches the runner first and teardown cases still run. The runner stops that group and never kills by port, unless `runningServer` is `kill`.

**Dependencies.** All new packages are optional peers, loaded when they are needed, with an error that says what to install. `ajv` and `ajv-formats` check JSON Schemas; a run with `test.operations`, `--list` and `--write-suites` do without them. `@mswjs/interceptors` records or throttles a server.

## Left out

- **The `spectest` package.** It is unchanged. It can become a wrapper that maps its flags and `spectest.config.js` onto this runner; that work belongs in its repository and needs no subpath here.
- **The plugin API.** `reporter` and hooks cover the known uses. Publish more when a second consumer needs it.
- **Inert options**, such as `proxy`, and the table of browser user agents.
- **Bodies** other than JSON and URL-encoded forms in cases made from a document. Such operations are skipped with the reason. Suites may send any body `fetch` accepts.

## Follow-up work

- Streaming assertions for SSE, JSON Lines and JSON sequences, with limits on items and time. Operations that only stream are skipped today.
- `sdksmith test --changed-since`, from [diff.ts](../src/diff.ts): follow changed components back to operations, and run everything when the impact is unclear.
- Checking documented response headers.
