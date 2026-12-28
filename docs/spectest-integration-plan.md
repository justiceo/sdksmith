# Integrate Spectest into sdksmith

**Status** — Proposed. This plan targets sdksmith 0.10.0 (`bb4a5ebd`) and Spectest 3.2.2 (`6d7af21` in `justiceo/spectest`). All new commands and APIs below are proposals.

## Outcome

A team can lint, compare, generate and test an API from the same OpenAPI source. The same cases can run against a local handler, a server started by the runner or a deployed API. An existing Spectest user can move one project at a time, keeping suites, hooks, case IDs and recordings.

Build one runner in this repository. Put process control in the CLI, test execution in an importable library and shared OpenAPI interpretation in ordinary TypeScript functions. Keep the existing `spectest` package working while the new entry points mature. Once parity is demonstrated, make that package a small compatibility wrapper.

The first release covers Spectest's existing use cases, joined OpenAPI input, operation selection, generated response validators and in-process execution. Defer change-based selection, streaming assertions, additional mutation strategies and a general runtime Zod compiler. Keep code-sample generation outside this work.

## Evidence and constraints

- Spectest has about 5,900 lines of implementation and 2,000 lines of unit tests. Its 1,341-line `src/plugins/openapi-loader.ts` mixes document traversal, example selection, authentication, links and negative cases. Its `src/cli.ts` owns scheduling, process exits, signals, assertions and reporting.
- In a local experiment, the existing CLI ran the Spectest `links.yaml` fixture against a generated sdksmith server. It sent `POST /orders`, used the returned ID in `GET /orders/order-123` and reported both operations covered. A second fixture passed with an integer ID and exited 1 with a string ID.
- Spectest's existing `safeParse` path accepted a generated response validator. For `self.id > 0`, the generated validator rejected `-1` with the custom message. Spectest's raw Ajv path accepted it. The selected validation mode must be visible.
- A loader-only pass over sdksmith's YAML test fixtures yielded 43 cases, 33 skipped. Missing inputs or auth, unsupported serialization and recursive references all contributed. Some fixtures are intentionally invalid. Track skip reasons and meaningful assertions instead of optimizing for a particular pass count.
- sdksmith emits TypeScript source. Its generator cannot hand a running test a Zod object without a loaded generated module. Spectest also supports handwritten tests with no OpenAPI document. Both paths must work without running a compiler during testing.

## Proposed user experience

```sh
sdksmith test --input ./openapi --base-url http://localhost:3000
sdksmith test --list
sdksmith test --operation getOrder --coverage-report
sdksmith test --negative-tests --coverage-report-file ./reports/coverage.txt
sdksmith test ./test/login.spectest.mjs
sdksmith test --write-suites ./scaffolds
```

The last five examples assume project configuration. The coverage file flag enables reporting. Running a named suite also works without `input`. Normal execution builds cases in memory and writes no generated SDK or suite files. Listing and scaffolding are separate, mutually exclusive modes. Neither starts a server, sends requests, invokes auth or case hooks, or writes a cassette. Loading user configuration and JavaScript suites can execute user code. Document that trust boundary.

```ts
// sdksmith.config.ts
import { defineConfig } from "sdksmith";

export default defineConfig({
  input: "./openapi",
  output: "./generated",
  includeServer: true,
  test: {
    baseUrl: "http://localhost:3000",
    testDir: "./test",
    startCmd: "bun run dev",
    coverageReport: true,
    negativeTests: { enabled: false, maxCasesPerOperation: 20, excludeTags: ["real-backend"] },
    auth: {
      bearerAuth: () => {
        const token = process.env.API_TOKEN;
        if (!token) throw new Error("Missing API_TOKEN");
        return { headers: { Authorization: `Bearer ${token}` } };
      },
    },
  },
});
```

For an in-process test, supply the application's handler and, optionally, its already imported operation objects. This example assumes a generated server with registered application handlers.

```ts
import { runTests } from "sdksmith/testing";
import { serverOperations } from "./generated/api/server.js";
import { server } from "./app.js";

const result = await runTests({
  input: "./openapi",
  fetch: server.fetch,
  operations: serverOperations,
});

if (!result.passed) throw new Error(JSON.stringify(result.summary));
```

Use a function accepting a single Web `Request` and returning a `Response` or promise. This accepts a generated `server.fetch` without requiring all overloads of the host's global `fetch`. Run the same requests on a real loopback server in integration tests.

### CLI and configuration rules

1. Add `test` to command dispatch in [cli.ts](../src/cli.ts). Parse its options in a dedicated module and dynamically import execution only for that command. Preserve implicit `generate`, global help/version, `--config` and `--no-config`. Give `test --help` its own usage. Reject flags that belong to other commands.
2. Add `test?: TestConfig` to [config.ts](../src/config.ts), its exhaustive key list and runtime checks. Destructure `test` alongside `lint` and `diff` before spreading generator options. Reuse [config-file.ts](../src/config-file.ts). Validate nested keys, finite positive limits, enums and incompatible combinations before side effects.
3. Resolve defaults, then project config, then explicit flags. Resolve config paths relative to the config file and CLI paths relative to the invocation directory. A partial CLI override such as `--negative-tests` sets only `enabled`, retaining the configured cap and exclusions. Use explicit tests for false values and empty arrays.
4. Split shared settings resolution from command-specific requirements. For `test`, load OpenAPI cases if `input` exists and discover `*.spectest.*` under `testDir` (default `./test`). A positional suite selects only that file, as in Spectest. Set `test.generateCases: false` to use a document for coverage while running only suites on disk. Use this when adopting scaffolded tests to avoid duplicate IDs. A missing named suite, no matching cases or a request for coverage/scaffolding without a document is an actionable error. A suite-only project needs neither `input` nor `output`.
5. Reuse top-level visibility, tag, deprecation and operation filters for OpenAPI selection. Keep `test.tags`, `--tags`, `--happy`, `--filter`, focus, failure snapshots and randomization as case-level controls. An operation selection must not accidentally run every unrelated handwritten suite. Show selected cases, prerequisites, excluded operations and skip reasons in `--list`.
6. Require an explicit target for execution in native mode. A supplied `fetch` bypasses all startup and health checks and uses a synthetic origin if needed. Network execution uses `baseUrl`. Only run build/start commands explicitly configured by the user. Treat document server selection as path-prefix selection, with the configured origin authoritative. Test relative prefixes, base paths and trailing slashes. Reject unexpected cross-origin targets before attaching credentials.

### Public surface and dependency boundaries

| Entry point | Responsibility |
| --- | --- |
| `sdksmith` | Existing generator, lint, diff, join and typed config. Only type imports from testing. |
| `sdksmith/testing` | `runTests(options)`, `planTests(options)`, test, suite, hook, diagnostic and result types. |
| `sdksmith/testing/helpers` | Existing suite helpers such as `focus`, `repeat`, `setup`, `teardown`, `delay`, `bombard` and `recording`. |
| `sdksmith/recordings` | `recordedFetch`, `useHttpRecordings` and their public types. Usable independently of the runner. |

- Library calls use explicit options. They never discover a project config or suites implicitly. Accept a path via `input`, an in-memory `document` or supplied `suites`. Disallow both document forms together. Discover files only with an explicit directory or filename. The CLI supplies its discovery defaults. An explicit file selection overrides directory discovery.
- `planTests` returns a read-only description of selected cases, dependencies, source pointers, validation modes and diagnostics. `runTests` uses the same internal planner. It resolves per-run values and returns `{ passed, interrupted, summary, results, diagnostics, coverage? }`. No global listeners, process exits, default console output or thrown assertion failures. Reject invalid configuration and fatal infrastructure errors after cleanup. Accept an `AbortSignal` and optional reporter callbacks.
- Keep the existing lifecycle hooks internally for loaders, preparation, request transformation and reporting. Expose the smallest useful contract first. Avoid publishing an unrestricted plugin API until a second consumer needs it.
- Use strict NodeNext, explicit `.js` imports, `unknown` at input boundaries, ordinary interfaces and the existing `tsc` build. Emit declarations for every public subpath. Keep runner imports out of generated code and browser-facing modules. A trial strict NodeNext check of Spectest produced 95 diagnostics, including unresolved import suffixes. Fix those by module, without loosening sdksmith's settings.
- Reuse `yaml` after checking fixture parity with `js-yaml`. Keep Ajv 2020 and `ajv-formats` as regular dependencies loaded only by raw-schema validation so a fresh CLI install can run tests. This increases install size. Measure the packed and installed deltas before release. Use an optional peer for `@mswjs/interceptors` with a targeted install hint when required. Keep Zod and CEL under their current peer policies.

## Implementation design

Keep the dependency direction simple. The CLI calls the public runner. The generator and case planner both consume shared OpenAPI functions. Neither imports the other. The transport and scheduler take planned cases and have no OpenAPI traversal logic.

| Proposed owner | Starting point |
| --- | --- |
| Shared document and operation functions in `src/` | Extract from [operations.ts](../src/operations.ts), [components.ts](../src/components.ts) and the existing preparation passes. |
| `src/testing/plan.ts` and `src/testing/openapi/` | Spectest's `find-suites.ts`, core plugins, OpenAPI loader and schema mutator. |
| `src/testing/run.ts`, `transport.ts`, `assertions.ts` | Extract the callable parts of Spectest's `cli.ts`, `http-client.ts` and schema validator. |
| `src/testing/cli.ts`, `reporter.ts`, `coverage.ts` | Map native flags, render the structured results, and adapt the existing console reporter, snapshots and coverage report. |
| `src/testing/server.ts` and `src/recordings/` | Keep process startup, preloads and cassette I/O independent of schema conversion. |

### 1. Share document interpretation

Use [loader.ts](../src/loader.ts) for files and joined directories, including bundle exclusion and `fileOf(pointer)`. Extract a small shared preparation function from [index.ts](../src/index.ts). Preserve the existing order of visibility filtering, schema reference hoisting and document filtering. Keep the original source available for diagnostics. Never mutate the caller's document or expand recursive references into an infinite tree.

Build an internal operation descriptor before emitting TypeScript. Reuse [json.ts](../src/json.ts) for local pointers, path items and reusable media, [core.ts](../src/core.ts) for `operationEntries` and [filter.ts](../src/filter.ts) for selection. Factor parameter overrides, effective security and status/media lookup out of generator-only functions where needed. Keep generator export names, expression strings and `SharedContext` out of the test planner.

Each descriptor needs the original operation ID if present, method, path template, source pointer, effective parameters, request body, responses, security, tags and server selection. Use method plus path template as the internal operation identity. Preserve Spectest's fallback case naming for missing IDs. Keep the operation ID, individual case ID and repeat index separate. A sanitized TypeScript export name is never a link target.

Separate eligibility from selection. First resolve the visible document with exclusions applied. Build the link and dependency indexes while all eligible operations are present. Then narrow to requested cases and prerequisites. Reuse the existing filter predicates without letting an early `operationIds` filter prune a required link source. For example, `--operation getOrder` in the linked-order fixture plans `createOrder` first and reports why. If that source is internal and `--exclude-internal` is active, the plan must block the dependent without sending either request.

Test paths only. Webhooks remain inbound handlers. Cover OpenAPI 3.0, 3.1 and 3.2, including `QUERY`, `additionalOperations`, `querystring`, reusable media types and parent tag selection. Unsupported transport methods or media produce explicit diagnostics. Keep external references outside the first release. Follow schema references only in schema positions so examples and arbitrary extension data remain literal.

### 2. Plan cases once

Move Spectest's discovery, core loader and OpenAPI loader into focused modules under `src/testing/`. Separate example selection, extensions, links, mutation and serialization. Feed listing, execution, scaffolding and coverage from the same descriptors and case plan. Coverage must never reparse a changing file or regenerate dynamic values.

- Keep JS, MJS, CJS, JSON, YAML and YML suites, both array and named suite shapes, setup/main/teardown, and handwritten dependencies on generated cases. Validate globally unique explicit IDs before filtering. Give unnamed handwritten cases stable internal IDs derived from source and index.
- Preserve one case per distinct named example across parameters, request and response. Keep `operationId+exampleKey` and the unsuffixed single case. Apply operation-level `x-spectest` first and example overrides second. Preserve status, tags, skip/reason, phase, dependencies, named hooks, security variants, dynamic generation, log capture and negative overrides.
- Select an explicit expected status first, then a same-key non-success response, then the lowest documented concrete 2xx. Preserve Spectest's default-only behavior in compatibility tests. Distinguish status expectations from response-schema lookup. A `default` schema alone must never turn an unexpected error into a successful positive case.
- Prefer explicit examples and documented defaults. Missing required values become reasoned skips unless supplied by a supported link. Expose [examples.ts](../src/examples.ts) synthesis through `test.synthesizeExamples`, off by default, even though mock servers use it by default. Validate synthesized candidates before dispatch. Never invent credentials or use synthetic values for negative seeds.
- Resolve `{{uuid}}`, `{{timestamp}}`, `{{shortId}}` and `x-spectest.generate` once per generated case per run. Preserve the chosen values across repeats and expose them to dependent links. Keep placeholders in scaffolds. Never serialize resolved credentials or hook closures. Mark cases needing manual hooks and protect edited scaffolds from accidental overwrite.
- Preserve supported response links, including request and response body pointers and headers, `$generated`, `$state` and body targets. Require an unambiguous positive source. Explain ambiguous or unsupported links and point to explicit dependencies and hooks. Index links before case filtering. Never add a prerequisite excluded by a visibility or explicit exclusion rule. Surface a blocked dependency instead.
- Enable negative generation only on request. Preserve field and seed selection, the 20-case default cap, `real-backend` exclusion, link/dependency exclusions and documented 4xx selection. Mutate one body, query or cookie field at a time on a copy. Confirm the seed is valid and the mutation violates its intended constraint. A validator compilation error cannot qualify a mutation. Keep generated negative IDs out of positive dependency lookup.

### 3. Run the dependency graph

Extract the scheduler, HTTP execution, assertions, server lifecycle and reporting from Spectest's CLI. Keep state in a run-local context and scheduler maps. Treat input suites as reusable. Store raw request and response data only where the runner and trusted hooks need it.

1. Validate dependencies across the combined suite set. Preserve setup, main and teardown as ordered phases. Allow dependencies on successful earlier phases in native mode. Reject cycles and dependencies on later phases with the complete chain. A missing prerequisite yields a failed precondition. Select eligible prerequisites transitively for `--operation` and show them in the plan.
2. Schedule ready cases concurrently. Apply delay, per-case timeout, run-level rate limiting, repeat and bombard counts. Keep unique attempt identities and stable result ordering independent of completion order. Define success of a repeated prerequisite as all attempts passing. Use the first declared attempt for linked output. Never let the last concurrent completion pick the output.
3. Resolve credentials from the selected scheme and variant, including `none`, session cookies and named hooks. Preserve Spectest's hook signatures and order through a typed adapter. Apply pending links before user `beforeSend`. Preserve `postTest`, `completedCases`, request IDs and correlated log capture. Publish dependency results only on success. Report the hook and case on failure without printing secrets.
4. Build a Web `Request` using shared serialization rules for path, query, whole query strings, headers, cookies and supported bodies. Factor pure serialization decisions out of the generator where possible. Keep emitted SDKs self-contained. Compare wire requests with generated client output in tests. Use raw transport for deliberately invalid requests so SDK input validation cannot short-circuit them.
5. Pass the same request through the injected handler or network transport. Link timeout and cancellation to the request signal. Dispose timers and listeners on success, failure or abort. A failed setup blocks main. Attempt teardown once with its own bounded cleanup signal, including on interruption. Stop only processes started by this run unless the caller explicitly selected an existing-server policy permitting otherwise.

| Outcome | Native CLI result |
| --- | --- |
| All executed assertions pass, with optional deliberate skips | 0 |
| Intentionally skipped case and dependents blocked solely by it | Report the chain as skipped, no failure |
| Unavailable example, auth or supported implementation | Record a reasoned skip. Honor `--fail-on-warning`. Fail if nothing is runnable solely due to unresolved inputs. |
| Failed assertion, timeout, missing/failed prerequisite, invalid plan, build/start or cleanup failure | 1 with the cause and affected case IDs |
| SIGINT | Stop scheduling, cancel outstanding work, finish cleanup, return 130 |

Keep process signal handlers and exit codes in the CLI adapter. Set `process.exitCode` after awaited writes. Keep library reporters optional and ensure reporter failure cannot bypass cleanup. Use stdout for primary results and stderr for progress and diagnostics. Keep captured server output out of machine-readable results.

### 4. Validate responses and report coverage

Assertions on explicit status, header presence/value and partial JSON run independently of schema checks. Handle empty bodies, 204, HEAD, malformed JSON and non-JSON content deliberately. A header presence check must handle `Headers.get()` returning `null`. Select the response by exact status, then class range, then `default`. Normalize the actual Content-Type before matching a declared media type.

| Input | Validation strategy |
| --- | --- |
| Handwritten `response.schema` | Honor the supplied `safeParse` schema or raw JSON Schema. Preserve explicit assertions. |
| OpenAPI with supplied `operations` | Match the generated operation by method and path. Check the ID when present. Use its matching response validator. Diagnose stale or missing mappings before sending where possible. Never silently fall back to weaker checks. |
| OpenAPI alone | Normalize OpenAPI 3.0 keywords and use Ajv 2020 with formats. Register local schema resources once per document, cache compiled validators per run and keep recursive references intact. |

When a generated case has a documented response schema, use it. Otherwise preserve Spectest's fallback to a matching example as a partial JSON assertion. Treat `false` as a real schema.

Use the generated module as an explicit runtime value, for example `serverOperations` or a map of imported operation constants. Do not infer behavior from `clientValidation`, import generated files by guessing output paths or evaluate emitted TypeScript. For CLI config, accept a lazy `test.operations` provider so lint and generation work before the first build.

Report validation mode and issue paths. If a selected raw response relies on `x-validations` or another unsupported assertion, issue a specific diagnostic, explain how to supply generated validators and mark the check incomplete. With `--fail-on-warning`, fail during planning for known gaps before making requests. Keep parsed transformations separate from the wire data used by assertions and links. Distinguish a legitimate status-only case from a missing validator.

Spectest currently calls `response.text()`. Until bounded streaming assertions exist, flag unsupported stream-only operations during planning. Cancel unexpected stream bodies promptly. For mixed media, explicitly request a supported finite representation. Never count an unread stream as a validated body.

Produce coverage from planned operation identities and actual attempts. Preserve generated passed, failed, skipped, handwritten coverage and uncovered categories. Preserve negative counts separately. Report partial example coverage, filtered cases and skip reasons. Match handwritten requests by method and template after removing the configured prefix. Prefer literal routes over parameterized matches and flag ambiguities. A failed example must remain visible even if another example passed.

### 5. Preserve recordings and server management

- Keep client-to-server requests separate from the server's outbound HTTP calls. `rps` limits the first. Recording and `outboundThrottle` instrument the second. Instrumentation requires a runner-owned child process. Reject incompatible reuse and injected-handler configurations before starting a run.
- Retain health polling, deadlines, startup crash detection and explicit reuse/fail/kill policies. Resolve emitted preload paths relative to their modules with `import.meta.url`. Verify the Node `--import` and Bun `--preload` paths from an installed tarball, including command wrappers. Keep the IPC readiness handshake and surface unrecorded Bun HTTP traffic as a failure.
- Share a single cassette implementation across preloads, `recordedFetch` and `useHttpRecordings`. Read cassette versions 1 and 2 and write version 2, as Spectest does. Preserve metadata, per-case headers, redaction before matching and writing, repeated interactions, exclusions and missing/exhausted entry behavior. Retain lossless text and binary handling. Replay with the default missing-entry policy must never fall through to a live request.
- Scope interception to explicit calls and restore patched globals on disposal, even on error. Keep `recordedFetch` usable without interception dependencies. Flush cassettes and snapshots before returning. Redact reporter output, snapshots and diagnostics as well as recordings. Never include resolved auth in scaffolds or coverage files.

## Migration and release

| Spectest 3.2.2 | Native sdksmith |
| --- | --- |
| `spectest --openapi <path>` | `sdksmith test --input <path>` |
| `spectest <suite>` | `sdksmith test <suite>` |
| `spectest generate openapi-tests --openapi <path> --output <dir>` | `sdksmith test --input <path> --write-suites <dir>` |
| `spectest.config.js` | Move runner settings into `test` in `sdksmith.config.*`. Move `openapi` to top-level `input`. |
| `openapiAuth`, `openapiHooks`, `openapiNegativeTests`, `openapiServer` | `test.auth`, `test.hooks`, `test.negativeTests`, `test.openapiServer` |
| `spectest/helpers`, `spectest/recordings` | `sdksmith/testing/helpers`, `sdksmith/recordings` |
| `*.spectest.*`, `x-spectest`, `.spectest/cassette.json` | Same names and formats |

Keep legacy config discovery in the compatibility adapter. Preserve the legacy order of defaults, project config, explicit config and CLI overrides, plus `--dir` path resolution. Never automatically combine two project config files. Map legacy flags in one place, including aliases, recording settings, coverage, auth and failure snapshots. Inventory undocumented or inert flags before promising support. Document deliberate differences in startup defaults, empty selections, dependency handling and validation.

Keep the original package independently releasable until compatibility tests pass. Publish the new sdksmith surfaces first. Then update the Spectest repository to depend on a tested sdksmith range, adapt arguments and configuration, and re-export helpers, recordings and existing root validation exports. The wrapper owns the `spectest` binary. sdksmith owns the `sdksmith` binary. Avoid a reverse dependency. Expose the legacy CLI adapter and root validation exports through a narrow compatibility subpath consumed by the wrapper. Test against the packed public exports to prevent imports from private `dist/` paths. Preserve Spectest's MIT notice in source and package artifacts.

### Delivery sequence

Each stage should be a reviewable commit with its tests. Keep intermediate internals private until the advertised command works end to end. The initial estimate of **9–15 engineering days** assumes reuse of Spectest's runner and fixtures. Re-estimate after the baseline and strict port. It excludes follow-up features and release coordination across repositories.

| Stage | Work | Exit criterion |
| --- | --- | --- |
| 0 · Baseline | Pin both revisions. Capture local fixture results, case IDs, skipped reasons, exit behavior, coverage and sanitized cassettes. Record current package sizes. | An offline comparison harness can reproduce both linked-order and invalid-widget experiments. |
| 1 · Runner | Port typed cases, handwritten loaders, filters, hooks, scheduler, assertions, helpers and injectable transport into `src/testing/`. | Handwritten suites run twice in one process without mutating input, leaking listeners or exiting. |
| 2 · OpenAPI | Extract shared descriptors. Port example selection, links, security, extensions, negative cases and coverage. | Spectest fixture plans match the baseline or have a documented difference. Generator outputs and lint/diff fixtures stay stable. |
| 3 · Native integration | Add CLI/config, subpath exports, listing, scaffolding, generated Zod support and in-process execution. | The same linked positive and deliberately invalid cases work in process and over loopback. Suite-only mode works without an SDK. |
| 4 · Server and recordings | Port child lifecycle, IPC, redaction, matching, recording APIs, throttling and preloads. | Replay a baseline cassette offline, verify failure paths and run installed-package checks under Node and Bun. |
| 5 · Compatibility | Run both CLIs against the same fixtures. Update README, support matrix, examples, migration guide and changelog. Prepare the wrapper separately. | All intended differences are documented. Each package passes clean-install tests and can be rolled back independently. |

Use a feature branch while commands and dependencies are incomplete. The existing main-branch workflow can publish source changes automatically. Choose the appropriate minor version before merging the public feature. Keep the last standalone Spectest release available as the rollback target. A wrapper rollback must require no suite or cassette conversion.

## Verification and release gates

- **Baseline and parity.** Port the 16 Spectest unit test files and relevant fixtures. Compare planned requests, hook order, statuses, dependencies, normalized coverage and process outcomes. Normalize only nondeterministic values such as timing, temporary paths and generated IDs. Replace public-network examples with controlled local servers. Retain subprocess tests for actual signals and preloads.
- **Document processing.** Exercise joined inputs, excluded bundles, inherited parameters, path item references, recursive schemas, literal `$ref` examples, missing references, version differences, internal and deprecated items, query strings and custom methods. Run discovery over all 16 sdksmith example specs without sending traffic. Compare operation inventories to generation and explain exclusions.
- **Planning and execution.** Test named and singular examples, overrides, missing auth, auth variants, links into bodies, log capture, duplicate IDs, dependency cycles, excluded prerequisites, setup failure, intentional skip propagation, signal cancellation, timeouts and teardown failure. Use deterministic clocks and injected generators for repeatability. Assert zero transport calls from list/scaffold modes.
- **Validation.** Cover valid and invalid raw and generated responses, nullable fields, recursive references, boolean schemas, CEL, transformed fields, exact/range/default statuses and wrong media types. Assert negative requests reach the handler. Test a never-ending response to catch accidental buffering.
- **Recording.** Test legacy cassette round trips, missing and exhausted entries, secrets in headers/query/body/logs, large numbers, binary payloads, wrapper commands, child crashes, overlapping cases, throttling and disposal after exceptions. Fail replay tests on any unexpected network access.
- **Distribution.** Run `bun run typecheck`, `bun run lint`, `bunx biome format .`, `bun run knip`, `bun run build`, `bun test` and `bun run pack:dry-run`. Regenerate fixtures and inspect any diff. Install actual tarballs in clean projects on the supported Node minimum, a current Node release and Bun. Exercise every export and both binaries with and without optional peers. Verify generator-only consumers load no runner, Ajv or interceptors. Check the browser demo and compile generated examples.

## Follow-up work

After parity, consider bounded SSE, JSON Lines and JSON sequence assertions with explicit item and time limits. For `test --changed-since`, start from [diff.ts](../src/diff.ts), follow referenced components back to affected operations and include dependencies. Fall back to the full selected suite when impact is ambiguous. Revisit a shared runtime schema compiler only if direct testing needs generated-validator semantics without a build step.
