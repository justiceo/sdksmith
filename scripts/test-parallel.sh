#!/bin/sh
# The whole suite, in five processes that share nothing. Fails if any of them does.
cd "$(dirname "$0")/.." || exit 1
bun test test/converter.test.ts test/coercion.test.ts test/internal.test.ts test/single-file-names.test.ts test/client.test.ts & a=$!
bun test test/server test/join test/lint test/diff test/config & b=$!
bun test test/mcp & c=$!
bun test test/realworld & d=$!
bun test test/testing test/recordings & e=$!
status=0
for job in $a $b $c $d $e; do wait $job || status=1; done
exit $status
