# sdksmith

Convert OpenAPI 3.0.x, 3.1.x and 3.2.x documents into Zod 4 validators, inferred TypeScript types, operation metadata, route maps, an optional typed client SDK, an optional typed server that enforces the document's `security`, an optional MCP server (with a Cloudflare Workers entry point and an OAuth authorization server for MCP clients), reusable component validators, security credential validators, and document metadata. It also [tests an API](#testing-an-api) against its document.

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
--input <path>              OpenAPI YAML or JSON file, or a directory of them. Required, here or in a config file.
--output <dir>              Directory for generated files. Required, here or in a config file, unless --bundle is all you want.
--output-file <name>        Generated file name for --single-file. Default: schemas.ts.
--overlay <file>            Apply an Overlay document to the input before anything reads it. Repeatable, in order.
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
--include-client-index      Emit an index of the client's functions for coding agents (api/client.md; implies the client).
--include-server            Emit a typed server stub with handler registration and test helpers (api/server.ts).
--include-server-auth       Emit verifiers for API keys, basic, cookies and JWTs (api/server-auth.ts; implies the server).
--include-mcp               Emit an MCP server exposing each operation as a tool (api/mcp.ts; implies the client).
--include-mcp-worker        Also emit a Cloudflare Workers entry point for the MCP server (api/mcp-worker.ts).
--include-mcp-oauth         Emit an OAuth authorization server for MCP clients (api/mcp-oauth.ts).
--client-validation <mode>  full (default) or none: a client that validates nothing and imports no schemas.
--no-descriptions           Leave OpenAPI descriptions out of the Zod schemas (and MCP tool schemas).
--no-pure                   Don't mark generated constants @__PURE__ for tree-shaking.
--include-tag <tag>         Keep only operations with this tag. Repeatable.
--exclude-tag <tag>         Drop operations with this tag. Repeatable.
--operation <operationId>   Keep only this operation. Repeatable.
--only-mcp                  Keep only operations that get an MCP tool (x-mcp).
--single-file               Emit schemas.ts instead of api/schema.ts, api/operations.ts, and api/router.ts.
--strict-objects            Generate strict object schemas where possible.
--media-type <value>        Include an additional request/response media type. Repeatable.
--exclude-internal          Omit x-internal items from the generated API and bundle.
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

## A Directory as Input

`--input` also takes a directory. Every `.yaml`, `.yml` and `.json` file directly inside it is joined into one document, files starting with `_` first. Paths and components merge, and `#/components/...` references resolve across files. An operation may be defined only once, and a component twice only if both are the same; otherwise the error names both files.

```sh
npx sdksmith --input api --output src/generated --bundle openapi.json
```

`--bundle` writes the joined document as JSON, for consumers that want one file.

## Overlays

`--overlay <file>` applies an [Overlay](https://spec.openapis.org/overlay/latest.html) document to the input before anything reads it: generation, `--bundle`, `lint`, `diff` and `test`. One document can then be shaped for each audience, such as a public SDK without the admin operations:

```yaml
# public.overlay.yaml
overlay: 1.2.0
info:
  title: The public API
  version: 1.0.0
actions:
  - target: $.paths.*[?@.tags[?@ == 'admin']]
    remove: true
  - target: $.info
    update:
      description: The public part of the Shop API.
```

```sh
npx sdksmith --input api --overlay public.overlay.yaml --output sdk/public --include-client
```

- Repeat the flag to apply several overlays in order, or list them as `overlays` in the config file. Flags replace the config's list.
- Overlay 1.0, 1.1 and 1.2 are read: `update`, `remove`, `copy` and reusable actions. `extends` is not; the overlay applies to the `--input`.
- An action whose target selects nothing changes nothing, as the specification says. It is reported as a warning, `overlay.noEffect`. With `--fail-on-warning` that fails generation, `lint` and `diff`, and stops `test` before it runs.
- `diff` applies overlays to `--input` only. `--base` is compared as given, so compare with a bundle that was written with the same overlays.
- An overlay file kept in an input directory is not joined into the document.
- Overlays need `json-p3`, an optional peer dependency, for JSONPath (RFC 9535): `npm install -D json-p3`.

In code, `applyOverlay` of `sdksmith/overlays` does the same with documents that are already parsed:

```ts
import { applyOverlay } from "sdksmith/overlays";

const { document, warnings } = await applyOverlay(openApiDocument, overlayDocument);
```

## Config File

`sdksmith.config.{ts,mts,js,mjs,json}` in the working directory (or `--config <path>`) holds the same options in camel case. Flags override it. A TypeScript config needs Bun or Node 22.18+.

```ts
import { defineConfig } from "sdksmith";

export default defineConfig({
  input: "api",
  output: "src/generated",
  bundle: "openapi.json",
  includeServer: true,
  lint: { operationId: { prefix: "file" }, tag: "file", summary: true, security: { explicit: true } },
});
```

## Lint

`sdksmith lint` checks the document against the rules in the config's `lint` key and exits 1 if any are broken. Every rule is off until configured: `operationId`, `tag`, `summary`, `security`, `responses`, `requestBody`, `inputNames`, `keywords`, `extensions`, `paths`, and `custom` for rules written as functions.

## Diff

`sdksmith diff` compares the document with an earlier one and exits 1 on a breaking change:

```sh
git show origin/main:openapi.json | npx sdksmith diff --base - --input api
```

`--all` lists compatible changes too. `--allow <code>[@<pointer>]` accepts a breaking change deliberately. Schemas are compared by structure, so renaming a component is not a change.

## Testing an API

`sdksmith test` sends requests made from the document's examples, and checks each response against its documented status, content type and schema:

```sh
npm install -D ajv ajv-formats              # checks JSON Schemas; not needed with test.operations, below
npx sdksmith test --input openapi.yaml --base-url http://localhost:3000 --coverage-report
npx sdksmith test --list                    # what would run, and why the rest would not
npx sdksmith test --operation getOrder      # one operation, and what it depends on
npx sdksmith test --negative-tests          # invalid requests and credentials too, which must be refused
npx sdksmith test login.spectest.yaml       # one suite, alone
```

It exits 0 when every case passed, 1 when one did not and 130 when interrupted. `sdksmith test --help` lists the flags. The rest is in the config file's `test` option:

```ts
export default defineConfig({
  input: "openapi.yaml",
  output: "src/generated",
  test: {
    baseUrl: "http://localhost:3000",
    startCmd: "node server.js", // started before the run with PORT set, and stopped after it; optional
    auth: { bearerAuth: () => ({ headers: { authorization: `Bearer ${process.env.API_TOKEN}` } }) },
    operations: async () => (await import("./src/generated/api/server.ts")).serverOperations,
  },
});
```

With `operations`, responses are checked by the generated Zod schemas, `x-validations` rules included. Without it they are checked against the document's JSON Schemas, and a warning says which rules are not. The generated TypeScript needs a runtime or loader that resolves imports without extensions, which Node alone does not: use `bunx --bun sdksmith test` or `node --import tsx node_modules/sdksmith/dist/cli.js test`, or import your compiled output.

### Cases from the document

- Each distinctly named example, across parameters, body and responses, is a case called `operationId+example`. An operation without named examples has one case, `operationId`. An example under an error response expects that status.
- A case that lacks an example, or an `auth` hook for its security scheme, is skipped with the reason; `--fail-on-warning` turns that into a failure. `--synthesize-examples` makes values up from the schemas.
- A response's `links` supply the parameters that have no example, and order the cases: `getOrder` runs after the `createOrder` whose ID it uses. Beside the standard expressions, `$generated.<field>` and `$state.<key>` work. `x-spectest-requestBodyTarget` on a link sets one field of the body, by JSON pointer.
- `{{uuid}}`, `{{timestamp}}` and `{{shortId}}` in an example become fresh values on every run.
- `x-spectest`, on an operation or an example, adjusts a case: `status`, `tags`, `skip`, `skipReason`, `phase` (`setup`, `main` or `teardown`), `dependsOn`, `security` (a variant of the auth hook, or `none`), `generate`, `beforeSend` and `postTest` (names in `test.hooks`), `captureFromLogs`, and `negative`.

### Negative tests

`--negative-tests` (or `negativeTests: { enabled: true }`) adds requests that must be refused:

- Invalid input: each breaks one constraint of the body, the query or a cookie, and expects the operation's lowest documented 4xx other than `401` and `403`.
- Refused credentials, for each operation whose `security` allows no anonymous access: none at all, and made-up ones for each alternative. They expect `401`, or `403` if that is all the document has, and need no `auth` hooks.
- Missing scopes: with an `insufficientScope` variant of a scheme's `auth` hook, valid credentials that lack the operation's scopes, which expect `403`.

```ts
auth: {
  bearerAuth: {
    valid: () => ({ headers: { authorization: `Bearer ${process.env.API_TOKEN}` } }),
    insufficientScope: () => ({ headers: { authorization: `Bearer ${process.env.UNSCOPED_TOKEN}` } }),
    invalid: () => ({ headers: { authorization: `Bearer ${process.env.EXPIRED_TOKEN}` } }), // instead of a made-up one
  },
},
```

Operations tagged `real-backend` (see `excludeTags`) or with `x-spectest: { negative: { enabled: false } }` get none. `negativeTests: { auth: false }` leaves out the credentials, for a server that locks out a client after several bad ones.

### Suites

`*.spectest.{js,mjs,cjs,ts,json,yaml}` files under `./test` hold cases of your own, with or without a document. `--write-suites <dir>` writes the document's cases as such a file, to edit.

```js
export default {
  name: "Login",
  setup: [{ name: "reset", endpoint: "/test/reset", request: { method: "POST" } }],
  tests: [
    {
      name: "log in",
      endpoint: "/login",
      request: { method: "POST", body: { user: "ada" } },
      response: { status: 200, json: { ok: true } }, // also headers, and schema: Zod or JSON Schema
    },
    { name: "profile", endpoint: "/me", dependsOn: ["log in"], request: { credentials: "include" } },
  ],
};
```

`sdksmith/testing` exports the `TestCase` and `TestSuite` types, and `sdksmith/testing/helpers` has `focus`, `skip`, `setup`, `teardown`, `delay`, `repeat`, `bombard`, `recording` and the hook composers. Loading a config file or a JavaScript suite runs its code, even with `--list`.

### In a test runner

`runTests` never exits the process, prints or looks for files on its own. Give it a `fetch` to test a handler in the same process:

```ts
import { runTests } from "sdksmith/testing";

const run = await runTests({ input: "openapi.yaml", fetch: server.fetch, operations: serverOperations });
expect(run.results.filter(({ status }) => status === "failed")).toEqual([]);
expect(run.passed).toBe(true);
```

`run.coverage` has a row for each operation, and `planTests` returns the cases without running them.

### Recording a server's outbound requests

`--recording record` saves the HTTP requests that the started server makes to `.spectest/cassette.json`, and `--recording replay` answers them from it. In replay, a request without a recording fails rather than reach the network. This needs [`@mswjs/interceptors`](#recording-http-requests) and a `startCmd` that runs Node or Bun directly.

Credential headers are redacted by default; `recordingRedact` adds `headers`, `query`, `fields` and `values`. `outboundThrottle` limits the server's request rate to a backend: `[{ match: "api.example.com", rps: 5 }]`.

### Stored data

`storage` gives the server that `startCmd` starts temporary databases, and checks what the run leaves in them:

```ts
test: {
  baseUrl: "http://localhost:3000",
  startCmd: "node server.js",
  storage: {
    main: {
      type: "postgres", // or mysql, sqlite, d1, mongodb, dynamodb, redis
      url: "postgres://localhost:5432", // the database server; not for sqlite and d1
      schemaPath: "./db/schema.sql", // or a folder of migrations
      beforePath: "./test/main.before.yaml", // the rows to start from; you write it
      afterPath: "./test/main.after.yaml", // the rows to expect; recorded on the first run
    },
    cache: { type: "redis", url: "redis://localhost:6379" },
  },
},
```

Each run makes its own databases on those servers and removes them afterwards. It never changes a database that a `url` names. After the first full run that passes, check the recorded file for existing bugs and commit it. From then on a full run that ends differently fails and lists the rows. If the new data is right, delete the file and run again. A run of only some cases compares nothing, and nothing is recorded when `CI` is set.

Both files have a list of rows for each table, one row per line:

```yaml
users:
  - { id: 1, email: ada@example.com, created_at: <now-1d> }
  - { id: users#1, email: bob@example.com, created_at: <now> }
orders:
  - { id: orders#1, user_id: users#1, status: paid, expires_at: <now+1h> }
```

- `orders#1` is a generated ID. It stands for the same one wherever it is, also in other storages and inside text such as the Redis key `session:users#1`. IDs that the starting rows spell out stay as they are, so write those that requests use. Order and numbering do not matter when comparing.
- `<now>`, `<now+1h>` and `<today>` are times relative to the run, with units `s`, `m`, `h` and `d`. `<now s>` and `<now ms>` are numbers since 1970.
- `<any>` is any value but null. `ignore: ["users.password_hash", "*.etag", "audit_log"]` writes it for a column of one table or of all, and leaves out whole tables.
- `\#` and `\<` keep text that only looks like a placeholder.

`sdksmith test --trace-storage` runs one case at a time, and tells which one made each difference.

| Type | The server gets | Notes |
| --- | --- | --- |
| `postgres` | `DATABASE_URL` | Needs `pg`. |
| `mysql` | `DATABASE_URL` | Needs `mysql2`. MySQL 8 without TLS also needs `?allowPublicKeyRetrieval=true` in the `url`. |
| `sqlite` | `DATABASE_URL`, as `file:<path>` | Needs Node 22.13 or Bun. |
| `d1` | `D1_PERSIST_TO` | Takes `databaseId` from the Wrangler config. Start with `sh -c 'wrangler dev --port $PORT --persist-to "$D1_PERSIST_TO"'`. |
| `mongodb` | `MONGODB_URI` | Needs `mongodb`. Rows may use Extended JSON, such as `{ $date: … }`. |
| `dynamodb` | `AWS_ENDPOINT_URL_DYNAMODB`, a region and credentials | Needs DynamoDB Local without `-sharedDb`. `schemaPath` has the input of CreateTable, as JSON or YAML. |
| `redis` | `REDIS_URL` | Takes an empty database from 1 to 15. Its tables are `string`, `hash`, `list`, `set`, `zset` and `stream`, with rows of `key`, `value` and `expires`. |

`env` names another variable for the URL, or is a function from these variables to others. Two storages of one kind need it.

`init` and `verify` replace a step, or extend it by calling `runDefault`. An error that either throws fails the run:

```ts
init: async ({ url, runDefault }) => { await runDefault(); await seedSearch(url); },
verify: async ({ tables, runDefault }) => {
  await runDefault();
  if (tables.orders.some(({ total }) => total < 0)) throw new Error("an order has a negative total");
},
```

### Coming from Spectest

This is Spectest 3 as part of sdksmith. Suites, `x-spectest` and cassettes work as they are.

| Spectest | sdksmith |
| --- | --- |
| `spectest --openapi <path>` | `sdksmith test --input <path>` |
| `spectest generate openapi-tests --output <dir>` | `sdksmith test --write-suites <dir>` |
| `spectest.config.js` | the `test` option of `sdksmith.config.*` |
| `openapi`, `openapiAuth`, `openapiHooks`, `openapiNegativeTests` | `input` (top level), `test.auth`, `test.hooks`, `test.negativeTests` |
| `--tags a,b` | `--tag a --tag b` |
| `spectest/helpers`, `spectest/recordings` | `sdksmith/testing/helpers`, `sdksmith/recordings` |

What changed:

- Nothing is started unless `startCmd` is set, and `PORT` comes from `baseUrl` instead of being 8080.
- A case without a `status` expects any 2xx, where it accepted anything.
- `headers: { name: true }` now fails when the header is missing.
- `repeat` runs one after the other.
- Selecting cases also selects those they depend on.
- `userAgent` is sent as written. The `proxy` option, which did nothing, is gone.

## Recording HTTP requests

`sdksmith/recordings` saves the HTTP requests a program makes to a file, a cassette, and answers them from it later. `recordedFetch` wraps one `fetch`. `useHttpRecordings` covers every request the process makes, and needs `npm install -D @mswjs/interceptors`.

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

Every generated constant is wrapped as `/* @__PURE__ */ (() => (...))()` so bundlers drop the schemas and operations a program never reads; importing one client function pulls in only its own schemas. Pass `pureAnnotations: false` (or `--no-pure`) for plain `export const X = z.object(...)` output. OpenAPI `description`s become `.describe(...)` calls, so they reach `z.toJSONSchema` and MCP tool schemas; `includeDescriptions: false` (or `--no-descriptions`) leaves them out for smaller browser bundles.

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

Each operation also gets `XRequest` and `XResponses` (the types of its Zod schemas) and `XInput`: its path parameters, query and JSON body merged into one object, as parsed values. Body fields keep their names, and a parameter whose name another location also uses (or `body`, when the body isn't an object and so stays under `body`) gets its location as a prefix, `path_id` or `query_id`, as MCP tool arguments do.

To generate only part of an API, pass `includeTags`, `excludeTags`, `operationIds` or `onlyMcp: true` (operations that get an MCP tool) (or `--include-tag`, `--exclude-tag`, `--operation`, `--only-mcp`). Components that no kept operation reaches are dropped too.

Pass `includeClient: true` (or `--include-client` on the CLI) to additionally emit `api/client.ts`, a typed fetch-based client SDK built from the same operation metadata:

```ts
import * as z from "zod";
import { getUserOperation } from "./operations.js";
// ClientConfig, ClientResult, clientRequest, etc. follow.

export async function getUser<const C extends ClientConfig>(config: C, input?: ClientOperationInput<typeof getUserOperation.request>, options?: ClientOptions) {
  return clientCall(config, getUserOperation, input, options); // a ClientResult, or the data with throwOnError
}

export function createClient<const C extends ClientConfig>(config: C) {
  return { getUser: (input?, options?) => getUser(config, input, options) };
}
```

```ts
import { createClient } from "./api/client.js";

const client = createClient({ baseUrl: "https://api.example.com", bearerToken: "..." });
const result = await client.getUser({ params: { id: "..." } });
if (result.success) console.log(result.data);
```

Each generated function returns a `ClientResult<T, E>` instead of throwing. The response body is parsed and validated against the Zod schema for the matched status (exact status, then `NXX` range, then `default`). Only a 2xx response whose body passes is a success, `{ success: true, status, response, data }`. Anything else is `{ success: false, status, response, data, error?, issues? }`: `data` is the raw body, `error` the parsed body of a documented error response (typed from the operation's non-2xx responses), and `issues` the Zod issues when a body breaks its schema. Only `application/json` request/response bodies are specially handled; other media types still compile but aren't serialized/parsed automatically.

The client config also takes:

```ts
const api = createClient({
  baseUrl,
  credentials: "include", // sent on every request
  throwOnError: true, // calls return the data, and throw a ClientError otherwise
  onRequest: async ({ operation, headers }) => {
    // Runs before every request, with the operation's operationId and security.
    if (operation.security?.some((requirement) => "recaptchaToken" in requirement)) {
      headers.set("x-recaptcha-token", await recaptcha(operation.operationId));
    }
  },
  onResponse: ({ response }) => {
    if (response.status === 401) signOut();
  },
});

const site = await api.hostingGet({ params: { serviceId } }); // typed as the 200 body
```

A `ClientError` carries `status`, `operationId`, `response`, `data`, `error` and `issues`. The return type follows `throwOnError` only when it is the literal `true` (or `false`) in the config; a `boolean` gives a union.

Pass `clientValidation: "none"` (or `--client-validation none`) for browser bundles: the client then imports the operations module for its types only, keeps a schema-free copy of each operation (method, path, security, statuses), and validates nothing. Responses are typed by their schemas' input shape, since no transform runs, and a field the server adds later can't break a deployed page. On a 126-operation API, importing one function cost 1.7 KB gzipped this way, against 72 KB with validation, most of that Zod itself and a custom format's dependency.

### Retries

The client sends each request once unless `retry` is set, in the config or for one call:

```ts
const api = createClient({ baseUrl, retry: 2 }); // up to two more attempts
// The same, with the waits spelled out in milliseconds: retry: { attempts: 2, delay: 500, maxDelay: 30_000 }

await api.reportGet({ params: { id } }, { retry: 0 }); // this call once
```

- A request is sent again after a `429`, `502`, `503` or `504`, and when there was no response at all. Other responses are returned as they are.
- Only a request that is safe to repeat is sent again: a `GET`, `HEAD`, `OPTIONS`, `PUT`, `DELETE` or `QUERY`, and any operation that declares an `Idempotency-Key` header. For such an operation the client makes a key and sends the same one with every attempt, unless the call passes its own. A `POST` without that header is never sent twice, not even after a `429`.
- The wait doubles from `delay` up to `maxDelay`, and part of it is random. A `Retry-After` header is waited for instead, and a longer one than `maxDelay` ends the retries with that response.
- `onRequest` and `onResponse` run once, not once per attempt. Aborting the request's `signal` ends the wait.

### An index of the client for coding agents

Pass `includeClientIndex: true` (or `--include-client-index`) to also emit `api/client.md`: how to call the client, and one line for each of its functions with its input, request, result, errors and credentials.

```md
## pets

- `listPets({ query?: { limit?: number, status?: ("available" | "sold")[] } })`: GET /pets. List pets. Returns `Pet[]`. Errors: default `Problem`.
- `createPet({ body: { name: string, kind?: "cat" | "dog" } })`: POST /pets. Add a pet. Returns `Pet`. Errors: 422 `object`. Auth: oauth (pets:write).
```

A coding agent that reads it can find the function for a task and call the typed client, without reading the OpenAPI document or the generated code. Point the agent at it from your `AGENTS.md` or `CLAUDE.md`. The types are a summary: objects are written out one level deep, and long lists of optional fields are cut short. The exact types are those of the client. In single-file mode it is `client.md`, beside the output file.

### Streaming responses

For responses with `itemSchema`, the client returns an `AsyncIterable` in `result.data` (directly with `throwOnError: true`). The server handler can return an async generator. For example, with an operation named `events` whose event `data` contains a JSON object:

```ts
server.route.events(async function* () {
  yield { event: "created", data: { id: 1 } };
});

const result = await client.events();
if (result.success) {
  for await (const event of result.data) {
    console.log(event.data.id);
    break; // Closes the response stream.
  }
}
```

For SSE, set `properties.data.contentSchema` to describe the JSON payload. When a stream mixes text and JSON, give each `oneOf` or `anyOf` branch a distinct `event` name using `const` or `enum`. Only branches with a `contentSchema` use JSON decoding. Mixed streams use `message` for an omitted or empty event name. Simple `allOf` fragments can declare the event fields. Without `contentSchema`, supply string data to avoid a framing error.

The client checks each item as it arrives. Invalid JSON or a schema mismatch throws during iteration. `clientValidation: "none"` keeps framing and JSON decoding. A stream-only response with an unexpected Content-Type fails before iteration, even with validation disabled.

If an operation offers both streaming and buffered responses, the client checks for an exact media type first. For a buffered response such as `application/problem+json`, it then tries configured wildcards in order from `application/*+json` to `application/*` to `*/*`.

Server-side checks follow `validateResponses`. For multiple streaming media types, set the response Content-Type with `reply` to select one. MCP skips operations whose only successful responses are streams.

### Server handlers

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

### A server that enforces the spec

Pass `handlers` and `security` to `createServer` and the document's `security` is enforced for every operation, with no router table to keep in step:

```ts
import { accept, createServer, reject, skip, type ServerHandlers, type ServerSecurity } from "./api/server.js";

type App = { db: Database };

// One verifier per security scheme the API uses; a missing one is a compile error, and createServer throws.
const security = {
  bearerAuth: async ({ credential, app }) => {
    if (!credential) return skip(); // absent: try the operation's next alternative
    const token = await app.db.tokens.find(credential);
    return token ? accept({ userId: token.userId }, token.scopes) : reject(401); // a bad token never falls back
  },
  sessionCookie: async ({ credential, app }) => {
    const session = credential ? await app.db.sessions.find(credential) : undefined;
    return session ? accept({ userId: session.userId }) : credential ? reject(401) : skip();
  },
} satisfies ServerSecurity<App>;

// One handler per operation (a missing one is a compile error), getting the flat input (XInput).
const handlers: ServerHandlers<App, typeof security> = {
  getUser: async ({ userId }, { principal, app, reply }) => {
    // principal is what the verifier that accepted the request returned: { userId } here, for either scheme
    const user = await app.db.users.findVisibleTo(principal.userId, userId);
    return user ?? reply(404, { message: "Not found" });
  },
  // ...
};

const server = createServer({
  context: (request) => ({ db }), // per request; handlers and verifiers get it as `app`
  security,
  handlers,
  refine: { createOrder: (schema) => schema.superRefine(checkTotals) }, // rules the spec can't state
  formatError: (error, context) => ({ message: error.message, code: error.code }), // the server's own 4xx/5xx bodies
  validateResponses: "report", // or "error" (true): check replies; serve passing ones as parsed
  onResponseIssues: (issues, { operation }) => log.warn("contract_violation", operation?.operationId, issues),
});
```

The rules:

- An operation's requirements are alternatives, tried in order; the schemes inside one must all accept, checked in the order written. `security: []` is public, and an empty `{}` alternative makes authentication optional.
- A verifier gets the credential already extracted (the bearer token, the basic credentials, or the API key from its header, query or cookie), the scheme, the requirement's scopes, the operation, the path parameters as matched, the raw request (`rawHeaders`, `rawBody`, for signature checks) and `app`. It returns `skip()`, `accept(principal, grantedScopes)` or `reject(status, body?)`.
- `skip()` moves to the next alternative; when every alternative skips, the answer is `401`. `reject` answers at once. `accept` is followed by a scope check: a required scope missing from the granted ones is a `403`. Scopes are compared as they are, so expand a scope that implies others before granting it.
- A `401` has a `WWW-Authenticate` challenge for the operation's HTTP schemes, which says `error="invalid_token"` for a rejected bearer token; the `403` for a missing scope says `error="insufficient_scope"` and names the scopes. A header given to `reject(status, body, headers)` replaces it.
- A handler gets `principal`, which is what the accepting verifier returned, and `undefined` for an anonymous request. `auth` has the principals by scheme name, for a requirement that combines schemes; `principal` is then the first that is not `undefined`, so a scheme that names nobody, such as a captcha, is passed over. Hooks get both, once the request is authenticated.
- Both are typed from the operation's own `security` and your verifiers, so write `ServerHandlers<App, typeof security>`: without the second argument they are `unknown`.
- Authentication runs before validation, so an anonymous caller gets a `401` and not validation details.
- Requests go through `onRequest` (before matching; return a result to answer, for CORS preflight or maintenance), then matching, authentication, parsing (with `refine`), `beforeHandler(input, ctx)` (for input-dependent rate limits), the handler, the response check, and `onResponse(result, ctx)` (logging, extra headers), which sees every response, errors included.
- JSON and `application/x-www-form-urlencoded` bodies are parsed (add the form media type to `mediaTypes`). `handle()` takes a `rawBody` beside a pre-parsed body, for frameworks that parse first.

Without `security` or `handlers`, nothing is enforced: `route.<operation>()` registration works as before, with a warning for the first operation that requires credentials. Pass `security` to enforce it there too. `security: false` enforces nothing, with `handlers` as well, for when something in front of the server authenticates.

### Ready-made verifiers

Pass `includeServerAuth: true` (or `--include-server-auth`) to also emit `api/server-auth.ts`, with verifiers for the common schemes. Use them, mix them with your own, or build on the functions they are made of. They use only Web Crypto, so they run on Node 20+, Bun, Deno and Workers.

```ts
import { apiKeyVerifier, cookieVerifier, jwtScopes, jwtVerifier } from "./api/server-auth.js";

const security = {
  bearerAuth: jwtVerifier(
    { issuer: "https://id.example.com/", audience: "https://api.example.com", jwksUrl: "https://id.example.com/jwks.json" },
    async (claims, { app }) => {
      const user = await app.db.users.findBySubject(claims.sub);
      return user && { principal: { userId: user.id }, scopes: jwtScopes(claims) }; // undefined is a 401
    },
  ),
  sessionCookie: cookieVerifier({
    secret: [env.COOKIE_SECRET, env.OLD_COOKIE_SECRET], // the first signs, all verify
    find: async (id, { app }) => {
      const session = await app.db.sessions.find(id);
      return session && { principal: { userId: session.userId } };
    },
  }),
  serviceKey: apiKeyVerifier([{ key: env.BILLING_KEY, principal: { service: "billing" }, scopes: ["invoices.write"] }]),
} satisfies ServerSecurity<App>;
```

| Verifier | Checks |
| --- | --- |
| `credentialVerifier(find)` | Any scheme with a credential: skips an absent one, and rejects one that `find` returns nothing for. |
| `apiKeyVerifier(keys)` | Keys known at startup, in constant time. For keys in a database, use `credentialVerifier` and look up `await hashKey(key)`. |
| `basicVerifier(find)` | Decodes the username and password, and hands them to `find`. |
| `cookieVerifier({ secret, find })` | A cookie from `signCookie`: its signature, name and expiry. |
| `jwtVerifier(options, find?)` | A JWT's signature, `iss`, `aud`, `exp` (required) and `nbf`. RS, PS, ES256, ES384 and EdDSA keys from `jwksUrl`, or HS256 with `secret`. Without `find`, the principal is the claims. |
| `webhookVerifier({ secret, tolerance? })` | A delivery signed as [Standard Webhooks](https://www.standardwebhooks.com) says, for an operation whose scheme is its `webhook-signature` header. The principal is `{ id, timestamp }`. It needs the body as received: with a body that your framework parsed, pass `rawBody` or `bodyBytes` to `server.handle()`. |

| Function | Does |
| --- | --- |
| `signCookie({ name, value, secret, maxAge })`, `verifyCookie({ name, cookie, secret })` | Sign a value and its expiry for `Set-Cookie`, and read it back. The value is signed, not encrypted. |
| `verifyWebhook({ headers, payload, secret, tolerance? })` | Checks a Standard Webhooks delivery: the `webhook-id`, `webhook-timestamp` and `webhook-signature` headers against the body as received, with a `whsec_...` secret. Returns `{ id, timestamp }`, or `undefined` for a wrong signature or a timestamp more than `tolerance` seconds (default 300) from now. |
| `verifySignature({ payload, signature, secret, encoding? })` | Checks any other webhook's HMAC-SHA256, in hex or base64. Checking a timestamp against replays is up to you. |
| `jwtReader(options)`, `jwtScopes(claims)` | Check a JWT outside a verifier (a WebSocket, say), and read its `scope` or `scp`. |
| `constantTimeEqual(a, b)`, `hashKey(key)`, `decodeBasic(credential)` | The smaller pieces. `hashKey` is for random keys, not for passwords. |

- An empty or unset secret, key, issuer or audience throws when the verifier is made, so a missing environment variable stops the server.
- `audience` is required, since a token that the same issuer made for another API is otherwise accepted. `audience: false` allows that, for issuers that set none.
- JWT keys are cached for 10 minutes, and fetched again, at most every 30 seconds, for a token that names an unknown one. While the issuer can't be reached, the last keys keep working; without any, the request is a `500`.
- Cookies are sent by browsers on requests other sites cause too. Set `SameSite=Lax` (and `HttpOnly; Secure`) on a session cookie.
- Webhook senders repeat deliveries. Remember the `id` that `verifyWebhook` returns to act on each one once. Several secrets may be given while one is being replaced.

### Handler types and test helpers

Handler inputs, return values, and `reply()`/raw reply statuses are all inferred from the operation, so returning a body that doesn't match the response schema is a type error. Requests that match no route answer `404`, and requests that fail validation (or have an unparseable body) answer `400` with the Zod issues. A thrown handler error becomes a `500`, or whatever `onError(error, context)` returns; it also gets errors thrown by hooks, verifiers and the context factory. `createServer({ validateResponses: true })` also checks each reply against its response schema at runtime and turns mismatches into `500`s, which is useful in development and tests; a reply that passes is served as parsed, so undeclared fields are dropped.

For tests, the stub ships with example data and helpers:

- `serverExamples.<operation>` holds an example `request` (`params`, `query`, `headers`, `cookies`, `body`) and an example body per response status. Examples come from the document's `example`/`examples`; where there are none they are synthesized from the schema (`default`, `const`, `enum`, `format`, and min/max constraints are honored).
- `server.inject("getUser", overrides?)` sends the operation's example request, merged with any overrides, through the full server in-process and returns `{ status, headers, body }`. No network is involved. `headers` and `cookies` take credentials too: `server.inject("getUser", { headers: { authorization: "Bearer test" } })`.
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
  /users/{userId}/suspension:
    put:
      operationId: suspendUser
      x-mcp:
        servers: [admin] # only on the "admin" server, served at /admin
```

A boolean works at the root, on a path item, or on an operation, and the most specific one wins; without any, every operation gets a tool. The object form goes on operations, and its optional `enabled` acts like the boolean (without it, the operation inherits from its path or the root).

`servers` splits the tools into several MCP servers: an operation that lists names (1-63 lowercase letters, digits and `-`, starting with a letter) is a tool on those servers only, and every tool without `servers` is on every server. The server without a name is `mcp`, so `mcp` can't be listed; it has only the tools without `servers`, and a named server has those and its own. Listing servers opts the operation in, as `enabled: true` would, and can't be combined with `enabled: false`. `createMcpServer({ server: "admin" })` is the `admin` server (`mcpServers` lists every name), and reports itself as `<title> (admin)`. An x-mcp `description` replaces the generated one exactly as written, and `name` also renames the operation in discovery mode and in the `tools` allowlist. A root `x-mcp` object is ignored, because Redocly uses that for documenting MCP servers; any other non-boolean root value is an error. Tool names stay unique: a clash gets a `_2`, `_3` suffix and a `name.collision` warning. Malformed values are reported as `invalid.mcpExtension` errors, and unknown keys as `unsupported.mcpExtension` warnings.

By default the server lists one tool per operation, and every tool's schema goes into the model's context. For an API with hundreds of operations, that is hundreds of kilobytes before the model does anything. For large APIs, `mode: "discovery"` lists three tools instead and lets the model find what it needs:

- `search_operations({ query?, limit? })` returns matching operation names, methods, paths and summaries, ranked by matches in the operation name, path, tags, method and description ("create invoice" finds `POST /invoices`). It returns up to `limit` results (default 20, max 100), plus `total`, the number of matching operations. An empty query matches every operation.
- `describe_operation({ name })` returns the operation's description, hints, input JSON Schema and, when documented, its output JSON Schema.
- `call_operation({ name, arguments })` validates the arguments against that schema and calls the API, exactly like the operation's own tool would.

The `tools` allowlist applies in both modes. Discovery mode also sends default `instructions` in `server/discover` that explain the three tools, unless you pass your own.

Pass `includeMcpWorker: true` (or `--include-mcp-worker`) to also emit `api/mcp-worker.ts`, a Cloudflare Workers entry point that serves the MCP server at `/mcp`, and each server an `x-mcp` `servers` list names at `/<name>`. It reads these bindings:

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

With `MCP_AUTHORIZATION_SERVER` set, the worker is an OAuth protected resource (RFC 9728) for an authorization server you run: it serves `/.well-known/oauth-protected-resource` (and `…/mcp`, and `…/<name>` for each named server, each naming its own path as the resource) naming that issuer, answers a request without a bearer token with `401` and `WWW-Authenticate: Bearer resource_metadata="…"`, and forwards the caller's token. When the API answers `401` to a tool call, the worker answers `401` with `error="invalid_token"` instead of a tool error, so the client signs in again. The authorization server must issue tokens the API accepts; the worker validates none itself. It forwards only the caller's own token, so it answers `500` if `API_TOKEN` or `MCP_AUTH_TOKEN` is also set.

### An authorization server for MCP clients

ChatGPT apps, claude.ai connectors and the Gemini and Antigravity apps sign in with OAuth. Pass `includeMcpOauth: true` (or `--include-mcp-oauth`) to emit `api/mcp-oauth.ts`, an OAuth 2.1 authorization server (authorization code with PKCE, public clients) to run on the API's own host. The access token it issues is whatever your `issueToken` returns, typically an ordinary API token, so the API's existing token checks, scopes and revocation keep applying, and the MCP worker stays a protocol adapter that holds no secrets. It has no dependencies and runs on Workers, Node 20+, Bun and Deno.

```ts
import { createMcpOAuth, mcpClients } from "./api/mcp-oauth.js";

const oauth = createMcpOAuth({
  issuer: "https://api.example.com", // the worker's MCP_AUTHORIZATION_SERVER
  resource: "https://mcp.example.com/mcp",
  consentUrl: "https://app.example.com/connect", // your page: signs the user in, shows the app, calls authorize()
  scopes: ["orders.read", "orders.write"], // default: every scope the document names
  clients: mcpClients, // the built-in list; extend or narrow it
  codes: {
    put: (code) => db.oauthCodes.put(code), // stores codeId, subject, a SHA-256 hash of the code, client, scopes...
    take: ({ subject, codeId, hash }) => db.oauthCodes.takeIfHashMatches(subject, codeId, hash), // atomic: a code works once
  },
  issueToken: ({ subject, client, scopes }) => createApiToken(subject, { label: client.name, scopes }),
});

// Metadata (/.well-known/oauth-authorization-server), token and dynamic registration endpoints:
const response = await oauth.fetch(request); // undefined for any other request

// On the consent page's backend, for a signed-in user (protect this call from CSRF):
const client = oauth.describeClient({ clientId, redirectUri, state }); // { name, redirectHost, deniedUrl }, or why not
const approved = await oauth.authorize(user.id, { clientId, redirectUri, codeChallenge, state, scopes, resource });
if (approved.ok) redirect(approved.value.redirectUrl);
```

What it checks: PKCE with S256 only; codes are random, stored only as a hash, expire after 10 minutes (`codeLifetimeMs`) and are spent on first use, so a wrong verifier can't be retried; the token request must match the code's client, redirect URI and resource; redirect URIs must be on the client list or loopback; client names come from the list, never from the client (a registered loopback app is shown as "<name> on this computer"); client metadata URLs are matched, never fetched, so there is no SSRF risk and no cache; granted scopes must be a subset of `scopes`; token responses send `Cache-Control: no-store`. Dynamic registration is stateless (the client ID encodes the name and redirect URIs); pass `registerPath: false` to turn it off. Refresh tokens, confidential clients and OpenID Connect are not supported.

The built-in `mcpClients` list:

| Client | How it identifies itself |
| --- | --- |
| Claude (claude.ai) | Metadata URL `https://claude.ai/oauth/mcp-oauth-client-metadata`; redirect `https://claude.ai/api/mcp/auth_callback` |
| ChatGPT | Metadata URL `https://chatgpt.com/oauth/…client.json`; redirect `https://chatgpt.com/connector_platform_oauth_redirect` or `…/connector/oauth/<id>` |
| Gemini | Registers dynamically (as "Google") with `https://oauth-redirect…googleusercontent.com/…/user_bound_custom-mcp-<id>` redirects |
| Antigravity | Metadata URL `https://antigravity.google/oauth/client-metadata.json` |
| Desktop tools (Claude Code, MCP Inspector) | Register dynamically with a loopback redirect |

A minimal consent page reads `client_id`, `redirect_uri`, `state`, `code_challenge`, `code_challenge_method`, `scope` and `resource` from its query string, shows `describeClient(...).value.name` and the requested scopes, and on Allow posts them to an endpoint of yours that calls `authorize(userId, ...)` and redirects the browser to `redirectUrl`; on Cancel it redirects to `deniedUrl`.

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
| `includeClientIndex` | `false` (implies `includeClient`) |
| `includeServer` | `false` (requires `includeRouteMap`) |
| `includeServerAuth` | `false` (implies `includeServer`) |
| `includeMcp` | `false` (implies `includeClient`) |
| `includeMcpWorker` | `false` (implies `includeMcp`) |
| `includeMcpOauth` | `false` |
| `clientValidation` | `"full"`; `"none"` emits a client without runtime schemas |
| `includeDescriptions` | `true` |
| `pureAnnotations` | `true` |
| `includeInternal` | `true` |
| `includeTags`, `excludeTags`, `operationIds` | `[]` |
| `onlyMcp` | `false` |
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

## Vendor extensions

| Extension | Where | Effect |
| --- | --- | --- |
| `x-mcp` | root, path item, operation | Chooses which operations become MCP tools and overrides their name, title, description and hints. See above. |
| `x-enum-varnames`, `x-enum-descriptions` | enum schema | Parallel lists of names and descriptions. A named `State` enum exports `StateValues` as well as `StateSchema`. Descriptions appear in JSDoc and MCP. Mismatched lists produce warnings. |
| `x-internal: true` | path item, operation, parameter, component schema, property | `includeInternal: false` or `--exclude-internal` removes these, including operations inside callbacks in the public bundle. A remaining reference to a removed schema is an error. |
| `x-logo`, `x-tags` | info | `openApiMetadata.info.logo` and `.tags`. The logo URL also supplies the MCP server icon. |
| `x-tags` | component schema | `schemaTags` maps schema names to documentation tags. `includeTags` also retains these schemas and their dependencies. |
| `x-validations` | schema | CEL rules become Zod refinements. Requires the optional `@marcbachmann/cel-js` peer. |
| `x-trim` | string schema | Trims the string before other checks (`.trim()`). |
| `x-format-options` | string schema with a custom format | A JSON-safe object passed to the format's function. See [Custom string formats](#custom-string-formats). |
| `x-error-message` | string or array schema | Custom Zod error messages. A string applies to `minLength`, `minItems` and `format` (the common "required" case); an object keyed by keyword (`minLength`, `maxLength`, `pattern`, `format`, `minItems`, `maxItems`) sets each one. |

```yaml
name:
  type: string
  minLength: 1
  maxLength: 60
  x-error-message: { minLength: Enter a name., maxLength: Keep it under 60 characters. }
```

### CEL validation rules

Install `@marcbachmann/cel-js@8` in the generator and the application that runs these validators (Node 20.19+ or Bun). Only schemas using rules need the evaluator. The multi-file client with `clientValidation: "none"` imports no validators.

```yaml
type: object
required: [min, max]
properties:
  min: { type: integer }
  max: { type: integer }
x-validations:
  - rule: self.min + 1 <= self.max
    message: Invalid range
    messageExpression: "'max must be greater than ' + string(self.min)"
    fieldPath: .max
```

Rules run against the parsed value as `self`. Integer fields become BigInts for CEL arithmetic only. This includes matching pattern properties and fields in active conditional and dependent schemas. A false result, non-boolean result or evaluation error fails validation. A nonempty string from `messageExpression` overrides `message`. Invalid syntax is a generation error. Rules using `oldSelf` or Kubernetes-specific functions such as `isSorted` and `url` are skipped with a diagnostic. Diff treats new and changed request rules as tighter constraints.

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
| OpenAPI 3.0.x, 3.1.x and 3.2.x documents | exact | `openapi` must start with `3.0.`, `3.1.` or `3.2.`. 3.2 uses the 3.1 schema dialect. |
| `components.schemas` | exact/helper-backed | Generates named Zod schema exports and inferred types. |
| Local schema `$ref` | exact | Local JSON Pointers (including deep targets and `$defs`) and document-wide `$anchor` names resolve to generated symbols. Nested `$id` scopes and `$dynamicRef` are outside this support. |
| Keywords beside `$ref` | exact (3.1)/ignored (3.0) | In 3.1, `description` and `default` apply, constraints (`maxLength`, `minimum`, `pattern`...) become `.check(...)`, and `properties`/`required` merge with the target; annotations are ignored. On a lazy (recursive) or transformed target, a `.check()` constraint validates but is missing from `z.toJSONSchema`. In 3.0 they are ignored, as the spec says, with an `unsupported.refSibling` warning. |
| External `$ref` | unsupported | No filesystem or network reference loading. |
| `paths` and operations | exact | Generates operation exports and optional aggregate `routes`. |
| Local path item `$ref` and `components.pathItems` | exact | Conversion, filters, lint and diff follow chains. Fields at the use site take precedence. |
| `webhooks` | helper-backed | The router exports `webhooks` and `await parseWebhook(name, request)`. Check the signature first (`verifyWebhook` of `api/server-auth.ts` does, for Standard Webhooks) and pass an unread request (or parsed body). Check `result.success` for typed parts or `result.error`. Path filters preserve webhooks and their dependencies. |
| `query`, `additionalOperations` | exact | QUERY and extra HTTP methods work in filters, lint, diff, router, client, server and MCP. Extra methods preserve their spelling on the wire. Fetch runtimes may restrict some methods. |
| `in: querystring` | helper-backed | Use `query` for the entire value. Supports form-encoded fields and percent-encoded JSON via `content`. JSON queries use the raw URL when available, even if a framework also supplies parsed keys. Cannot be combined with individual query parameters. |
| `components.mediaTypes` | exact | Local media references resolve before media selection. |
| Path/query/header/cookie parameters | exact | Validators expect already-parsed values. |
| Non-default parameter serialization | metadata-only/unsupported | Metadata may be preserved; raw wire parsing is not generated. |
| Streaming responses (`itemSchema`) | helper-backed | SSE (`text/event-stream`), JSON Lines (`application/jsonl`, `application/x-ndjson`) and JSON sequences (`application/json-seq`). Use `properties.data.contentSchema` for JSON inside SSE. Streaming uploads are outside this support. |
| Request bodies and responses | exact | Selected media types default to `application/json`. |
| Reusable parameters, request bodies, responses, and headers | exact | Generates reusable validators where representable. |
| Security schemes | exact/metadata-only | Credential shape validators are generated; the server enforces requirements through your verifiers (see above). |
| `info`, `servers`, `tags`, `externalDocs` | metadata-only | Metadata includes `$self`, server names, tag summary, parent and kind, and OAuth device flows under `securitySchemes`. Selecting a parent with `includeTags` includes its descendants. |
| Deprecated operations/components | exact | Included by default; can be skipped with `includeDeprecated: false`. |
| Outbound client SDK (`includeClient`) | exact/metadata-only | Opt-in `api/client.ts`; only `application/json` request/response bodies are serialized/parsed automatically. Retries are opt-in. `includeClientIndex` adds `api/client.md`. |
| Server (`includeServer`) | exact/metadata-only | Opt-in `api/server.ts`; enforces `security` through verifiers, JSON and form bodies; examples are synthesized best-effort where the document has none. |
| Server verifiers (`includeServerAuth`) | exact | Opt-in `api/server-auth.ts`; API keys, basic, signed cookies, JWTs and Standard Webhooks signatures. Not mutual TLS. |
| Overlays (`--overlay`) | exact | Overlay 1.0 to 1.2 with RFC 9535 JSONPath, through the optional `json-p3`. `extends` is not read. |
| MCP OAuth (`includeMcpOauth`) | exact | Opt-in `api/mcp-oauth.ts`; authorization code with PKCE S256 for public clients, stateless dynamic registration. |
| MCP server (`includeMcp`, `includeMcpWorker`) | exact/metadata-only | Opt-in `api/mcp.ts` and `api/mcp-worker.ts`; one tool per operation with flat arguments and documented output schemas, calls go through the generated client (JSON bodies only); MCP `2026-07-28`, plus the 2025 revisions without sessions, over stateless Streamable HTTP. |

JSON Schema and OpenAPI schema keywords:

| Keyword or feature | Support | Notes |
| --- | --- | --- |
| `type`, primitive strings, numbers, integers, booleans, arrays, objects | exact | Uses Zod primitives and object/array validators. |
| OpenAPI 3.0 `nullable` | exact | Emits nullable schemas. |
| OpenAPI 3.1 type arrays including `null` | exact | Emits nullable or union schemas where representable. |
| `enum`, `const` | exact | Literal-safe values are emitted deterministically. |
| `default` | exact/warning | Defaults are emitted when literal-safe and compatible enough to trust. |
| `description` | exact | Emitted as `.describe(...)` (parameter descriptions too), unless `includeDescriptions` is false. |
| `additionalProperties` | exact | `false` gives a strict object; an explicit `true` stays open even with `strictObjects`. |
| `format` for common strings | exact/unsupported | Known formats use Zod helpers; unknown formats are diagnosed. |
| `format` registered via `customFormats` | helper-backed | Emits a call to a consumer-supplied function; consumer owns validation/normalization and any runtime dependency. |
| String, number, array, and object bounds | exact | Uses native Zod checks where available. |
| `allOf`, `anyOf`, `oneOf` | exact/helper-backed | Validates sibling constraints as well as branches. Overlapping `oneOf` branches require exactly one match. |
| Recursive schemas | exact | Uses cycle handling where needed. |
| `propertyNames`, `patternProperties` | helper-backed | Uses generated refinements. |
| `prefixItems` | exact | Tuple positions beyond `minItems` are optional. Declared defaults fill omitted positions. `items: false` forbids a rest element. |
| `contains`, `minContains`, `maxContains` | helper-backed | Uses generated refinements. |
| `if`, `then`, `else`, `not` | helper-backed | Tests the original input, including branches that specify only `required`. These checks do not refine the inferred TypeScript type. |
| Boolean schemas (3.1+) | exact | `true` accepts any value and `false` rejects every value. |
| `x-validations` | helper-backed | CEL refinements support messages, message expressions and field paths. See [CEL validation rules](#cel-validation-rules). |
| `dependentRequired`, `dependentSchemas` | helper-backed | Uses generated object refinements. |
| `unevaluatedProperties: false` | helper-backed | Rejects extra keys when the evaluated names are static, including through `$ref` and `allOf`. Dynamic sets and `unevaluatedItems` still produce warnings. |
| `discriminator`, `defaultMapping` | helper-backed | Dispatches `oneOf` and `anyOf` by explicit mappings, component names or branch literals. A default branch handles missing and unknown values. Unresolvable dispatch warns and falls back to ordinary validation. |

This package is a converter, not a complete OpenAPI validator or HTTP parser. Generated request validators operate on parsed JavaScript values, not raw query strings, path strings, headers, or cookies.

## Release Process

Releases follow semantic versioning and are recorded in `CHANGELOG.md`.

1. Update generated behavior, tests, and documentation.
2. Move relevant `CHANGELOG.md` entries from `Unreleased` to the target version.
3. Update `package.json` version.
4. Run `bun run build`, `bun test`, and `bun run pack:dry-run`.
5. Publish with provenance from the release workflow, or manually with equivalent npm provenance settings.

