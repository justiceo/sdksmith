# Spectest storage plan

Dec 29, 2026 · @Justice

**Status** — Implemented in sdksmith 0.12.0, except the ready-made checks (see [below](#as-implemented)). The [README](../README.md#stored-data) documents its use.

Every run starts from a known database state and ends by comparing the result with an expected one. Both states are readable files, and tests stay exactly as they are.

- **db.before** is the starting data. You write it, and Spectest loads it.
- **db.after** is the expected result. Spectest records it on the first run, and you check it for existing bugs and commit it. After that, any difference in a full run fails.
- Both are YAML with one row per line. Generated IDs and times become placeholders, such as `orders#1` and `<now>`, so the files don't change between runs.

## Config

```ts
storage: {
  main: {
    type: 'postgres', url: 'postgres://localhost:5432',
    schemaPath: './db/schema.sql',
    beforePath: './test/main.before.yaml',
    afterPath: './test/main.after.yaml',
  },
  cache: { type: 'redis', url: 'redis://localhost:6379' },
}
```

- **Several databases:** name each one. IDs are matched across them, even in cache keys.
- **Types:** postgres, mysql, mongodb, sqlite, dynamodb, redis, d1. Each is a temporary database, passed to the server as `DATABASE_URL` or similar.
- **init** creates tables from `schemaPath`, a file or folder, then loads `beforePath`.
- **verify** compares the final data with `afterPath`. Leave it out for caches.
- **Overrides:** replace or extend either step. Ready-made checks: Verify errors

## Suggested order

1. Make setup errors fail the run. Today some are ignored or exit as a pass.
2. Build the default init and verify for Postgres, SQLite, DynamoDB and Redis.
3. Add overrides, other databases, and ways to hide random columns and trace a difference to its test.

## As implemented

- **A full run** is one that no flag, suite name or `focus` narrows. Other runs compare and record nothing.
- **Recording** needs every case to pass, and does not happen when `CI` is set: a missing file fails there.
- **Comparing** ignores the order of rows and the numbers in labels. Requests that run together finish in any order, so neither is the same twice. Rows are told apart by their other values, then by the rows they refer to and that refer to them.
- **Known values stay.** An ID that the starting data spells out is written as it is, so tests that use it need no change.
- **Tracing** (`--trace-storage`) runs cases one at a time and reads the databases after each. Guessing the case from the values in its requests would be faster, but could name the wrong one.
- **Setup errors** that used to pass: a `setup` case that could not run, `buildCmd` without `startCmd`, a `testDir` that does not exist, and `setUp` for `setup` in a suite.

## Left out

- **Ready-made checks.** The plan names them but does not say what they are. `verify` gets all rows as `tables`, so a check is a function that throws.
- **Handlers in the same process** (`fetch`). There is no environment to pass a database in, so `storage` needs `startCmd`.
- **Calendar months.** `<now+30d>` is not the same as a month from now; use `ignore` for such columns.
