#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

bun install --frozen-lockfile
bun check
bun lint
bun fmt --check src test scripts/*.ts package.json README.md tsconfig.json bunfig.toml
if [ -n "${RELEASED_AS:-}" ]; then
  bun run build --define "SLASH_PROGRAM='$RELEASED_AS'"
else
  bun run build
fi

failed="$(mktemp)"
find test -name '*.test.ts' | sort | xargs -P "${TEST_JOBS:-3}" -I{} sh -c '
  if bun test "$1" >/dev/null 2>&1; then echo "pass $1"; else echo "$1" >>"$2"; echo "again later $1"; fi
' sh {} "$failed"

result=0
while read -r file; do
  if bun test --max-concurrency 1 "$file" </dev/null; then echo "pass alone $file"; else
    echo "FAIL $file"
    result=1
  fi
done <"$failed"
if [ "$result" -eq 0 ] && [ -n "${RELEASED_AS:-}" ]; then
  answer="$(SLASH_HOME="$(mktemp -d)" SLASH_RELEASES_URL=http://127.0.0.1:1 dist/slash update 2>&1 || true)"
  echo "$answer"
  case "$answer" in
    *"your own build"*)
      echo "FAIL dist/slash is not a released program"
      result=1
      ;;
  esac
fi
exit "$result"
