import { endOfOutput } from "~/machines/channel.ts";
import { GROUP_KILLED, LEFT_PROCESSES, NO_FOLDER, SURVIVORS, WHILE_STOPPING } from "~/machines/session.ts";
import { LISTED } from "~/support/shell-processes.ts";
import { shellQuoted } from "~/support/shell-quoted.ts";

export type Command = string | readonly string[];

type Exec = { command: Command; cwd: string; env: Record<string, string>; endsLeftovers: boolean };

export const STRAYS =
  `${LISTED}\n` +
  "strays() { listed | awk -v own=$$ '" +
  "{ parent[$1] = $2; if ($3 == own && $4 !~ /^Z/) member[$1] } " +
  "END { for (pid in member) { at = pid; while (at != own && at > 1 && at in parent) at = parent[at]; " +
  "if (at != own) print pid } }'; }";

const OWN_GROUP = "-$$";

const FAMILY =
  'family() { listed | awk -v own=$$ -v self="$self" \'' +
  "{ parent[$1] = $2; if ($4 !~ /^Z/) { live[$1]; if ($3 == own) group[$1] } } " +
  "END { for (pid in live) { at = pid; while (at != own && at != self && at > 1 && at in parent) at = parent[at]; " +
  "if (at != self && pid != own && (at == own || pid in group)) print pid } }'; }";

const SURVIVE =
  'survive() { listed | awk -v list="$(echo $found)" \'' +
  'BEGIN { split(list, ids, " "); for (i in ids) wanted[ids[i]] } ' +
  "$1 in wanted && $4 !~ /^Z/ { left = 1 } END { exit NR && !left }'; }";

const END_THE_GROUP = [
  "self=$(exec sh -c 'echo $PPID')",
  FAMILY,
  SURVIVE,
  "found=$(family)",
  `kill -TERM ${OWN_GROUP} 2>/dev/null || exit`,
  "kill -TERM $found 2>/dev/null",
  "sleep 1",
  'found="$found $(family)"',
  "kill -KILL $found 2>/dev/null",
  "sleep 0.2",
  `if survive; then report ${SURVIVORS}; else report ${GROUP_KILLED}; fi`,
  `kill -KILL ${OWN_GROUP}`,
].join("; ");

const reporting = (mark: string) =>
  `report() { printf %s ${endOfOutput(mark)} | cat; printf '\\n%s %s\\n' ${mark} "$1" | cat >&2; }`;

const STOP_WHEN_THE_CLIENT_GOES = [
  "exec 3<&0",
  "stopped=",
  "trap 'stopped=1' HUP INT TERM",
  `( trap '' HUP INT TERM; cat <&3 >/dev/null 2>&1; ${END_THE_GROUP} ) >/dev/null &`,
  "watcher=$!",
];

const REPORT_THE_END = ['kill -KILL "$watcher" 2>/dev/null', 'report "$code"'];

const END_LEFTOVERS = [
  STRAYS,
  `[ -z "$(strays)" ] || code="$code ${LEFT_PROCESSES}"`,
  ...REPORT_THE_END,
  "trap '' HUP INT TERM",
  `kill -TERM ${OWN_GROUP} 2>/dev/null`,
  "sleep 0.2",
  `kill -KILL ${OWN_GROUP} 2>/dev/null`,
];

export function execScript({ command, cwd, env, endsLeftovers }: Exec) {
  const run =
    typeof command === "string"
      ? `"$shell" -c ${shellQuoted(command)}`
      : command.map((word) => shellQuoted(word)).join(" ");
  return (mark: string) =>
    [
      reporting(mark),
      `cd -- ${shellQuoted(cwd)} 2>/dev/null || { report ${NO_FOLDER}; exit; }`,
      ...Object.entries(env).map(([name, value]) => `export ${name}=${shellQuoted(value)}`),
      LISTED,
      ...STOP_WHEN_THE_CLIENT_GOES,
      "if command -v bash >/dev/null 2>&1; then shell=bash; else shell=sh; fi",
      `${run} </dev/null 2>&1 3<&-`,
      "code=$?",
      `if [ -n "$stopped" ]; then report "$code ${WHILE_STOPPING}"; exit; fi`,
      ...(endsLeftovers ? END_LEFTOVERS : REPORT_THE_END),
    ].join("\n");
}

export function fileScript(body: string[]) {
  return (mark: string) => [reporting(mark), "(", ...body, ")", 'report "$?"'].join("\n");
}

export const FAILED = {
  notFound: 10,
  isDirectory: 11,
  denied: 12,
  invalid: 13,
  truncated: 14,
  incomplete: 15,
} as const;

const refuseUnreadable = [
  `if [ -d "$f" ]; then exit ${FAILED.isDirectory}; fi`,
  `if [ ! -e "$f" ]; then exit ${FAILED.notFound}; fi`,
  `if [ ! -f "$f" ]; then exit ${FAILED.invalid}; fi`,
  `if [ ! -r "$f" ]; then exit ${FAILED.denied}; fi`,
];

const followLinks = [
  "links=0",
  'while [ -h "$f" ] && [ "$links" -lt 40 ]; do',
  '  to=$(readlink "$f")',
  '  case $to in /*) f=$to ;; *) f=$(dirname -- "$f")/$to ;; esac',
  "  links=$((links + 1))",
  "done",
];

export const readBody = (path: string, most: number) => [
  `f=${shellQuoted(path)}`,
  ...refuseUnreadable,
  `head -c ${most} < "$f"`,
];

export const writeBody = (path: string, bytes: number) => [
  `f=${shellQuoted(path)}`,
  ...followLinks,
  `if [ -d "$f" ]; then exit ${FAILED.isDirectory}; fi`,
  `if [ -e "$f" ] && [ ! -f "$f" ]; then exit ${FAILED.invalid}; fi`,
  `if [ -e "$f" ] && [ ! -w "$f" ]; then exit ${FAILED.denied}; fi`,
  'd=$(dirname -- "$f")',
  'mkdir -p -- "$d" || exit',
  "holder=$d in_place=",
  'if [ ! -w "$d" ]; then',
  `  if [ ! -e "$f" ]; then exit ${FAILED.denied}; fi`,
  "  holder=${TMPDIR:-/tmp} in_place=1",
  "fi",
  'if [ -f "$f" ] && [ ! -O "$f" ]; then in_place=1; fi',
  's="$holder/.slash-write-$$"',
  '(umask 077 && mkdir -- "$s") || exit',
  "trap 'rm -rf -- \"$s\"' EXIT",
  "trap 'exit 1' HUP INT TERM",
  't="$s/new"',
  "group() { ls -ldn -- \"$1\" | awk '{ print $4 }'; }",
  'if [ -z "$in_place" ] && [ -f "$f" ]; then',
  '  cp -p -- "$f" "$t" || exit',
  '  [ "$(group "$t")" = "$(group "$f")" ] || in_place=1',
  "fi",
  'cat > "$t" || exit',
  `if [ "$(($(wc -c < "$t")))" -ne ${bytes} ]; then exit ${FAILED.truncated}; fi`,
  'if [ -n "$in_place" ]; then',
  "  trap '' HUP INT TERM",
  `  cat < "$t" > "$f" || exit ${FAILED.incomplete}`,
  "else",
  '  mv -f -- "$t" "$f"',
  "fi",
];

export const canonicalBody = (path: string) => [
  `f=${shellQuoted(path)}`,
  ...followLinks,
  `if [ ! -e "$f" ]; then exit ${FAILED.notFound}; fi`,
  'if [ -d "$f" ]; then d=$f n=; else d=$(dirname -- "$f") n=$(basename -- "$f"); fi',
  `cd -- "$d" 2>/dev/null || exit ${FAILED.denied}`,
  'printf %s/%s "$(pwd -P)" "$n"',
];

export const infoBody = (path: string) => [
  `f=${shellQuoted(path)}`,
  'if [ -h "$f" ]; then echo symlink 0',
  'elif [ -d "$f" ]; then echo directory 0',
  'elif [ -f "$f" ]; then echo file $(($(wc -c < "$f" 2>/dev/null || echo 0)))',
  `else exit ${FAILED.notFound}; fi`,
];

export const lookBody = (paths: string[]) => [
  `for f in ${paths.map(shellQuoted).join(" ")}; do`,
  ...followLinks,
  "  rest=",
  '  while [ ! -d "$f" ] && [ "$f" != / ]; do rest=/$(basename -- "$f")$rest; f=$(dirname -- "$f"); done',
  `  f=$(cd -P -- "$f" 2>/dev/null && pwd -P) || exit ${FAILED.denied}`,
  "  f=${f%/}$rest",
  '  if [ -d "$f" ]; then kind=folder; elif [ -f "$f" ]; then kind=file; elif [ -e "$f" ]; then kind=other; else kind=none; fi',
  '  printf \'%s %s\\0\' "$kind" "${f:-/}"',
  "done",
];

export type Found = { path: string; kind: "file" | "folder" | "other" | "none" };

export const found = (looked: Uint8Array): Found[] =>
  Buffer.from(looked)
    .toString()
    .split("\0")
    .slice(0, -1)
    .map((line) => {
      const at = line.indexOf(" ");
      return { kind: line.slice(0, at) as Found["kind"], path: line.slice(at + 1) };
    });
