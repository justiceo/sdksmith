# Ports and adapters: a second server output

## Context

`--include-server` emits `api/server.ts`: a request engine (`serverCreate`: match, authenticate, parse, handle, check the reply) and `createServer`, which takes handlers in one of three styles: a `handlers` map getting the flat `XInput`, `route.x(handler)` getting the parsed request parts, and `route.x.raw(handler)` getting the whole request. In every style the handler is coupled to HTTP: it answers with `ctx.reply(status, body)`, reads dependencies from the per-request `ctx.app`, and all handlers of an API live in one map or one list of registrations. Nothing ties a handler to a file, and a handler can't be called, tested or reused without building that `ctx`.

This adds an opt-in alternative in the ports-and-adapters (hexagonal) style. The generator emits one TypeScript interface per tag (the port), and a generated adapter serves any objects that implement those interfaces. User code is plain classes or objects that receive parsed input and return a result. HTTP stays inside the adapter, which is the existing engine, unchanged.

This plan was checked against a prototype: a hand-written `api/ports.ts`, as this design would generate it, over the real `api/server.ts` that sdksmith 0.7.0 generates for a six-operation spec. The spec has two tags, an operation with two tags, an untagged public operation, optional authentication, a header parameter, a `default` and a `4XX` response, a response header, and bearer and API-key schemes. Thirteen requests went through `server.fetch`, and the type-level claims below were each checked with TypeScript 5.9 and 7.1 (`@ts-expect-error` where a claim says something must not compile). Counts marked *examples* come from the 16 specs in `examples/`: 2,559 operations.

## Design

### Option, files and modules

- **Option:** `includePorts?: boolean` (default `false`), CLI `--include-ports`. It implies `includeServer`, as `includeMcp` implies the client, and inherits the server's `invalid.serverWithoutRouteMap` check.
- **Output:** multi-file mode adds `api/ports.ts`, which imports types from `./operations` and `createServer` and types from `./server`. Single-file mode appends the same code after the server.
- **Unchanged:** every existing output, except two `export` keywords in `api/server.ts` (`ServerResponseBody`, `ServerPrincipal`), which `api/ports.ts` reuses rather than copies.
- **Generator modules:** `src/ports.ts` (`convertPortFunctions`) and `src/ports-helper.ts` (`portsHelperCode(): string[]`), mirroring `src/server.ts` and `src/server-helper.ts`.

### What is generated

For an operation `GET /todos/{todoId}` tagged `todos`, with `200`, `404` and `default` responses and bearer security:

```ts
/** The request parts getTodo receives: path, query, headers, cookies and body, as parsed. */
export type GetTodoParts = ServerInput<GetTodoRequest>;

/** GET /todos/{todoId} */
export type GetTodoResult =
  | PortReply<GetTodoResponses["200"], 200>
  | PortReply<GetTodoResponses["404"], 404>
  | PortReply<GetTodoResponses["default"], Exclude<PortAnyStatus, 200 | 404>>;

/** Operations tagged `todos`. */
export interface TodosPort<Caller = unknown, Context extends object = {}> {
  /** GET /todos. Authentication is optional. */
  listTodos: (input: ListTodosParts, ctx: Context & { caller?: Caller }) => Promise<ListTodosResult>;
  /** GET /todos/{todoId} */
  getTodo: (input: GetTodoParts, ctx: Context & { caller: Caller }) => Promise<GetTodoResult>;
}

export type PortImplementations<Caller = unknown, Context extends object = {}> = {
  todos: TodosPort<Caller, Context>;
  default: DefaultPort<Caller, Context>;
};

export function createPortServer<Context extends object = {}, V extends ServerSecurity<Context> = ServerSecurity<Context>, Caller = PortPrincipal<V>>(
  config: PortServerConfig<Context, V, Caller>,
): Server<typeof serverOperations>;
```

And what a dependent writes:

```ts
export class TodosService implements TodosPort<Caller, RequestContext> {
  constructor(private readonly store: TodoStore) {}

  async getTodo({ params }: GetTodoParts) {
    const todo = await this.store.find(params.todoId);
    return todo ? respond(200, todo) : respond(404, { message: "Not found" });
  }
  // ...
}

const server = createPortServer({
  context: () => ({ requestId: crypto.randomUUID() }), // per-request values, not dependencies
  security: { bearerAuth: ({ credential }) => (credential ? verify(credential) : skip()) },
  caller: ({ auth }) => auth.bearerAuth!, // optional: by default the caller is the accepted principal
  ports: { todos: new TodosService(store), default: { health: async () => ({ status: 200, body: { ok: true } }) } },
});
export default { fetch: server.fetch };
```

### Grouping operations into ports

- **One port per first tag, in document order.** `convertOperations` sorts the tags it emits into the operation metadata (`src/operations.ts:139`), so grouping reads `entry.operation.tags`, the document's own array. In the prototype, `tags: [todos, reports]` is emitted as `["reports", "todos"]`.
- **Untagged operations go to a `default` port** (`DefaultPort`).
- **Names:** interface `${PascalCase(tag)}Port`, key `camelCase(tag)`. A clash after sanitizing goes through `uniqueName` and its `name.collision` warning.
- **Methods are named after the operation:** the same names as the keys of `serverOperations` and the client's functions.
- **Members are function-typed properties, not method signatures.** TypeScript checks a method signature's parameters bivariantly, even under `strict`. With method syntax, a class could annotate a public operation's `ctx` as having a `caller`, or its input as having a path parameter the spec lacks, and both compiled in the prototype. With properties, both are compile errors, while an exact or narrower annotation still compiles. On the prototype itself, the switch caught two real mistakes:
  - its own class had annotated a defaulted query parameter as `number`, where the parsed type is `number | undefined`;
  - a service reading `ctx.requestId` had been passed to an adapter with no `context` option, so it would have read `undefined`.
- **Scale in the examples:** 746 operations are untagged (29%) and 133 have several tags (5%). Stripe and Twilio tag nothing, so their whole API would be one `DefaultPort` of 446 and 199 methods. Those are client-side examples; a server-side user owns the spec and can tag it. The `x-port` extension (follow-ups) is the escape hatch.

### Inputs: the parsed request parts

A port method's input is `ServerInput<XRequest>`: `{ params, query, headers, cookies, body }`, each present only when the operation declares it. This is the shape `route.x()` handlers already receive, and the shape callers of the generated client write. It is not the flat `XInput`, which the `handlers` map gets, for two reasons:

- **The flat input leaves out declared header and cookie parameters.** 372 operations in the examples (15%) declare a header parameter, such as SendGrid's `on-behalf-of` or Notion's `Notion-Version`.
- **The flat input renames a parameter when another location gains the same name**, as in `path_id` and `query_id`. A spec edit in one place then renames an argument in a handler nobody touched. In the examples, 27 operations have a path and a query parameter of the same name. The parts never rename anything.

Each operation also gets an `XParts` alias, so class methods can annotate their parameter in one word.

### The context argument

- **It is always an object.** Fields can be added later (`signal`, a request id) without breaking implementations, where a new positional argument would.
- **`Context` holds per-request values** returned by the `context(request)` option, such as a request id or a locale. Dependencies don't go here: they come through constructors or factory parameters, so a port can be built once and tested without a request.
- **`caller` follows the operation's effective security:**
  - required: `ctx: Context & { caller: Caller }`;
  - optional, when one alternative is `{}`: `ctx: Context & { caller?: Caller }`;
  - absent, when the operation is public: `ctx: Context`.

  The generator decides this from `entry.security`. In the prototype, reading `ctx.caller` in a public operation, or dereferencing it unchecked in an optional one, does not compile.
- **The caller's value:** what the `caller` option returns for the accepted principals (`{ auth, request, app }`). Without the option, it is the principal of the first scheme in the accepted alternative, typed as the union of the verifiers' principals (`PortPrincipal<V>`). An alternative that combines schemes, such as an API key and a bearer token, needs `caller` to merge them.

### Results

- **One union per operation, `XResult`, with one member per declared response:**
  - an exact status is its literal: `200`;
  - a range `NXX` is `PortStatusRange<"N">`, minus the exact statuses declared in that class;
  - `default` is `Exclude<PortAnyStatus, …>` of every status and range declared beside it, following the precedence the client already uses (exact, then range, then `default`).
- **Why literal sets rather than `number`:** 699 operations in the examples (27%) have a `default` response. The engine's own reply type gives `default` the status `number` (`ServerStatusCode` in `src/server-helper.ts`). With that, `status === 200` doesn't narrow a result, and `respond(200, errorBody)` compiles as the `default` member. With literal sets, both are fixed: a result narrows on `status`, `default` included, and a 200 with an error body is a compile error. The cost was measured on a synthetic port of 446 operations, each with a `default` response (Stripe's count): check time went from 0.57 s to 0.79 s. Error messages name the alias (`PortStatusRange<"4">`, `GetTodoResult`), not 500 literals.
- **Bodies and headers:** a member's body is the `z.input` of its `application/json` schema, as the engine's replies are. Its headers are the `z.input` of the declared response headers, required when the schema requires them. Undeclared headers still pass through `respond()`, as they do through `ctx.reply()`.
- **`respond(status, body?, headers?)`** returns a result with its status kept literal. Classes need it, because `implements` doesn't contextually type class methods: a plain `{ status: 200, body }` widens to `number` there and fails. An object literal typed by the port, such as a factory with a declared return type, gets contextual typing and can return plain objects.
- **Methods return `Promise<XResult>`**, not `XResult | Promise<XResult>`, so a direct caller always has one shape to await.

### The adapter

`createPortServer({ ports, security, context?, caller?, … })` takes every `createServer` option except `handlers` and `mock`. It returns the same `Server` (`fetch`, `handle`, `inject`, `route`), so `inject()`, `serverExamples`, the hooks, `refine` and `validateResponses` all work unchanged.

1. **Check the ports.** For each operation in the generated `portOperations` table (operation name to port key), it confirms the port has a method of that name, or throws: `createPortServer: the todos port has no deleteTodo method.`
2. **Build the server** with `createServer({ ...options, security: options.security ?? {} })`. The default matters: the engine enforces security only once some verifiers are given. In the prototype, an adapter called without `security` (from JavaScript, or through a cast) served a secured operation with a 200 and no credentials. With the default, `createServer` refuses to start: `no security verifier for apiKey, bearerAuth`. In the config type, `security` is required when the API uses any scheme, and optional when it uses none.
3. **Register every operation with `server.route[name]`**, which receives the parsed parts. Each route builds the context, computes the caller when a principal was accepted, calls `port[name](input, ctx)` as a method (so a class keeps its `this`), and answers with `ctx.reply(result.status, result.body, result.headers)`.

The runtime is one helper of about 40 lines in `portsHelperCode()`; per spec, the generator emits types and one table. `NoInfer` is not needed for the caller and context to infer correctly (checked), so consumers keep the current TypeScript requirement.

### What it catches

Checked in the prototype:

| Drift | Class with `implements` | Object literal typed by the port |
|---|---|---|
| Operation added to the spec | Compile error; `createPortServer` throws | Same |
| Operation removed from the spec | Not caught: the stale method stays | Compile error (excess property) |
| Status the operation doesn't declare | Compile error | Compile error |
| Body that breaks the schema | Compile error | Compile error |
| A 200 sent with the `default` body | Compile error | Compile error |
| Input field the spec lacks | Compile error | Compile error |
| `ctx.caller` read on a public operation | Compile error | Compile error |
| Port missing from `ports` | Compile error; `createPortServer` throws | Same |
| Port built for another `Caller` type | Compile error | Compile error |
| Port needing a `Context` value the `context` option doesn't return | Compile error | Compile error |
| `security` left out | Compile error; `createServer` throws | Same |

The class column depends on the members being properties (see Grouping). With method signatures, the input, `ctx.caller` and `Context` rows are not caught for classes.

At runtime, through `server.fetch`, the prototype answered:
- a missing required header parameter with 400;
- a missing token with 401, and a request with only a bearer token to an API-key operation with 401;
- an anonymous call to an optional-auth operation, with no caller;
- `respond(201, todo, { location })` with the `Location` header;
- the `default` response's 503 and the `4XX` response's 403 as returned;
- a 204 with no body;
- with `validateResponses: true`, a result whose body breaks its schema with a 500 (`code: "response"`).

`inject("health")` went through the adapter as it does through `createServer`. `inject("getTodo")` got a 401, because the example request carries no credentials (see Gaps).

## Implementation steps

1. **`src/core.ts`:** add `includePorts` to `ConvertOpenApiToZodOptions`, `ResolvedOptions` and `resolveOptions()` (default `false`). In `src/index.ts`, treat `includeServer` as on when `includePorts` is.
2. **`src/server-helper.ts`:** export `ServerResponseBody` and `ServerPrincipal`.
3. **`src/ports-helper.ts` (new):** `portsHelperCode()` with:
   - the types `PortStatusRange`, `PortAnyStatus`, `PortReply`, `PortAuth` and `PortPrincipal`;
   - `respond()`;
   - the `portServe()` runtime: check the ports first, then build the server with default verifiers, then register the routes.
4. **`src/ports.ts` (new):** `convertPortFunctions(operations, shared)`:
   - group entries by first document tag, or `default`;
   - emit `XParts` and `XResult` per operation, the result statuses computed from `entry.statuses` with the exact, range, `default` precedence;
   - decide caller presence from `entry.security`;
   - emit one interface per port, with function-typed property members, then `PortImplementations`, the `portOperations` table, `PortServerConfig` and `createPortServer`.
5. **Names:**
   - Reserve `XParts`, `XResult` and the port interface names in the same `usedTypeNames` map `convertOperations` uses for `XInput`, so single-file output can't clash with schema types. Store them on `OperationEntry`, as the input type name is.
   - Add `respond` and `createPortServer` to `runtimeExportNames` in `src/client.ts`, which keeps client function names off the runtime's exports in single-file mode.
6. **`src/index.ts`:**
   - single-file mode: append the ports helper and lines after the server;
   - multi-file mode: add `api/ports.ts`, with `import type * as z from "zod"`, type imports of each `XRequest` and `XResponses` from `./operations`, and `createServer` and the server types from `./server`.
7. **`src/cli.ts`:** add `--include-ports` (usage text, `parseArgs`, forwarding).
8. **Fixtures:** in `scripts/generate-fixtures.mjs`, write `expected-ports.ts` for the server fixtures (`operations`, `petstore`, `secured`), and assert it in `test/converter.test.ts` beside `expected-server.ts`. Regenerate; every `expected-server.ts` changes by the two exports. Add a fixture, or extend `secured`, so it covers what the prototype spec does: several tags, an untagged operation, optional authentication, a header parameter, `default`, `4XX` and a response header.
9. **`test/ports.test.ts` (new):** runtime tests through `server.fetch`, as `test/server-security.test.ts` does. Cover:
   - each runtime case above;
   - both startup errors, including a missing `security` option;
   - `this` inside a class method;
   - `validateResponses` rejecting a result that breaks its schema;
   - `inject()` through the adapter.
10. **Type test:** a `tsc` pass over generated output and a usage file, as `test/server-security.test.ts` runs for handlers. It needs:
    - one `@ts-expect-error` per compile-error cell of the table, for classes and object literals both, so a regression to method signatures fails the test;
    - the positive cases: narrowing on `status`, `default` included; caller typing; the default caller inferred from the verifiers.
11. **Real-world compile:** add `includePorts: true` to the conversion in `test/realworld.test.ts` and to the examples summary in `scripts/generate-fixtures.mjs`, so all 16 example specs, Kubernetes' 833 operations included, compile with ports.
12. **`README.md`:** a "Ports and adapters" subsection after the server section, the option-table row, the CLI flag and a Support Matrix row.
13. **`CHANGELOG.md` and `package.json`:** an entry under Added, and a version bump from 0.7.0 to 0.8.0. The publish workflow only bumps the patch.

## Open design calls made (flagging, with the choice taken)

- **Additive, not exclusive:** `--include-ports` adds a file and leaves `api/server.ts` and `createServer` as they are, rather than a `--server-style ports|handlers` switch. Nothing existing changes for current users, and a project can move one operation group at a time.
- **Parts, not the flat input** (reasons above). The server output then has two input shapes, as it already does between `route.x()` and `handlers`.
- **Grouping by first tag, with untagged operations in `default`.** No path-based guessing: in the examples, Twilio's paths all start with a date and then `Accounts`, so a heuristic would still produce one port.
- **No `number` escape for statuses.** A status computed at runtime, such as one passed through from an upstream API, must be narrowed to a declared one first. This is a deliberate check point, not a gap.
- **The default caller is the first accepted principal.** Combining schemes needs the `caller` option.
- **All ports are required.** `mock` mode with partial ports is a follow-up.

## Gaps found while prototyping

These predate this change, and ports inherit them. Each is a separate fix:

- **Required response headers are optional.** `convertHeader` in `src/components.ts` appends `.optional()` to every response header, even one declared `required: true`. A required `Location` on a 201 is therefore checked neither by the types nor by `validateResponses`.
- **A defaulted parameter is typed as possibly undefined.** A query parameter with a `default` is emitted as `.default(20).optional()`: the parse fills in 20, but the type stays `number | undefined`.
- **Generated imports have no extensions** (`./operations`), so the output doesn't compile under `moduleResolution: nodenext`. `api/ports.ts` follows the existing convention until that is fixed.
- **`inject()` can't type an auth header.** Its overrides only accept headers the spec declares as parameters, so injecting a request to a secured operation needs a cast, through the adapter too.

## Follow-ups, not in this change

- **Coverage:** list the declared responses an implementation never returns. This could be a type over per-operation status maps keyed by the spec's response keys, a runtime recorder in tests, or both.
- **Fakes:** a `PortImplementations` built from `serverExamples`, for the tests of code that calls ports in-process.
- **`x-port`:** an operation-level extension that moves an operation to a named port, for splitting a large tag, or a spec that tags nothing.
- **Other adapters:** MCP tools calling ports in-process, and the generated client implementing the ports, so a port can be local or remote without its callers changing.
- **HTTP needs the result type can't express yet:** streaming responses, file uploads, and cookies set by a result.

## Verification

- `bun run lint`, `bunx biome format .`, `bun run knip`, `bun run typecheck` and `bun test`. The pre-commit hook runs all but the typecheck.
- Fixture snapshots for `api/ports.ts`, plus the changed `api/server.ts` snapshots.
- `test/ports.test.ts`: runtime through `fetch`, and the type test.
- `test/realworld.test.ts`: every example compiles with `includePorts`.
- Run the generated output for one fixture under Bun, Node 20 (`server.handle`) and a Workers-style `fetch` export: the runtimes the README's server section lists for `createServer`.
