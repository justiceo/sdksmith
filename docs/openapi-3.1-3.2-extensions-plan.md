# OpenAPI 3.1 / 3.2 features and common `x-` extensions

Six phases, each its own commit and releasable alone. Phase 1 goes first because the later ones build on it.

## 1. Fix schemas that validate too little (`schema.ts`)
- Enforce keywords beside `anyOf`/`oneOf`/`allOf`; today `properties` and `required` there are dropped silently.
- Enforce `required`-only branches in `if`/`then`/`else`, and add `not`. Accept boolean schemas (`a: true`, `items: false`).
- Resolve `$defs`, `$anchor` and deep `$ref`s by hoisting their targets into named schemas before conversion, so cycle handling still works.
- These reject data that passes today, so the changelog lists them as breaking.

## 2. Simple extensions
- `x-enum-varnames` / `x-enum-descriptions`: emit `z.enum({ Active: "active" })` plus a named constant. Descriptions go into JSDoc and `.describe()`, so MCP tools show them. Lists that don't match the enum's length get a warning and are ignored.
- `x-internal` on operations, path items, parameters, schemas and properties: kept by default, removed with `includeInternal: false` / `--exclude-internal`. A public schema that needs an internal one is an error.
- `x-logo`: `openApiMetadata.info.logo`, and the MCP server's icon.
- `x-tags`: on a schema, [Redocly's meaning](https://redocly.com/docs/realm/author/reference/openapi-extensions/x-tags) (a docs section): emit a `schemaTags` map, and have `includeTags` keep matching schemas. Under `info`, as in the Medium and Twitter examples, it is a keyword list: metadata only.
- `x-codeSamples` (also `x-code-samples`): export existing samples separately, so they stay out of client bundles. `--code-samples` adds a generated TypeScript client sample per operation to the `--bundle` file, never replacing a handwritten one.

## 3. OpenAPI 3.1
- `webhooks`: typed schemas per webhook and `parseWebhook(name, request)`. Signature checks stay with the caller. Filters must keep schemas only webhooks use.
- Path item `$ref` and `components.pathItems`, in the converter, `lint` and `diff`.
- `unevaluatedProperties: false` where every property is known at generation time; otherwise keep the warning.

## 4. OpenAPI 3.2, except streaming
- `QUERY` and `additionalOperations` in the router, client, server, MCP, filters, `lint` and `diff`, through one shared operation iterator instead of separate `httpMethods` loops.
- `in: querystring`, `components.mediaTypes`, tag `summary`/`parent`/`kind`, server `name`, `$self`, and OAuth device flow metadata. `includeTags` on a parent tag includes its children.
- `discriminator`, including `defaultMapping`: check only the matching branch, for clearer errors.

## 5. Streaming (`itemSchema`)
- Server-sent events, JSON Lines and JSON sequences: the client returns a validated `AsyncIterable`, and server handlers can return one. Cancelling closes the connection.
- Use `contentSchema` to type the JSON inside an event's `data`. MCP skips stream-only operations with a warning.

## 6. CEL rules (`x-validations`)
- Support `rule`, `message`, `messageExpression` and `fieldPath`. A rule that throws fails validation; a rule that doesn't parse is a generation error.
- Evaluate with `@marcbachmann/cel-js` (MIT, no dependencies), imported only when a document has rules. `clientValidation: "none"` skips them.
- I tested it: `self.min + 1 <= self.max` throws on plain JSON numbers, so integers must become BigInt according to the schema.
- Rules using `oldSelf` or Kubernetes-only functions (`isSorted`, `url`) get a warning and are skipped.
- `diff` must treat rule changes as constraints; it treats every `x-` key as documentation today.

## Every phase
- Tests run the generated code on good and bad data, not just compare text. Update the example-spec snapshot, README support table (its `if`/`then`/`else` row overstates support today) and changelog.
- Not included: `$dynamicRef`, links, callbacks, external `$ref`s, multipart encoding, and separate `readOnly`/`writeOnly` schemas (no example spec sets `readOnly: true`).
