#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

bun install --frozen-lockfile
bun check
bun lint
bun fmt --check src test package.json README.md tsconfig.json bunfig.toml
bun run build

find test -name '*.test.ts' | sort | xargs -P "${TEST_JOBS:-3}" -I{} sh -c '
  log="$(mktemp)"
  if bun test "$1" >"$log" 2>&1 || bun test "$1" >"$log" 2>&1; then
    echo "pass $1"
  else
    cat "$log"
    echo "FAIL $1"
    exit 1
  fi
' sh {}
