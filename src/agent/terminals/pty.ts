import { type ShellExit, userEnvironment } from "~/agent/shell/process.ts";
import { COLUMNS, type Front, frontOf } from "~/agent/terminals/foreground.ts";
import type { ScreenSize } from "~/console/rendering/virtual-screen.ts";
import { procProcesses } from "~/support/proc.ts";
import { endGroups } from "~/support/process-group.ts";
import { restoreOnExit } from "~/support/restore-on-exit.ts";
import { RUNS } from "~/support/shell-processes.ts";
import { shellQuoted } from "~/support/shell-quoted.ts";

const LAST_OUTPUT_WAIT_MS = 200;
const ECHO = 0x8;
const CANONICAL = { darwin: 0x100, other: 0x2 } satisfies Record<string, number>;

const PS = [
  'tty=$(ps -o tty= -p $$ | tr -d " ")',
  "case $tty in",
  '  "" | *"?"*) echo "No terminal to run this in" >&2; exit 1 ;;',
  "esac",
  'others() { ps -A -o pid=,ppid=,tty= | awk -v t="$tty" -v a=$$ -v b="$1" \'' +
    "$3 == t && $1 != a && $1 != b && $2 != b { print $1 }'; }",
];

const procfs = (folder: string) => [
  `slash_proc=${shellQuoted(folder)}`,
  'read -r slash_stat 2>/dev/null <"$slash_proc"/self/stat',
  "slash_ids() { own=$4 tty=$5; }",
  "slash_ids ${slash_stat##*) }",
  '[ "$own" = $$ ] || tty=0',
  "case $tty in",
  '  "" | 0) echo "No terminal to run this in" >&2; exit 1 ;;',
  "esac",
  'others() { cat "$slash_proc"/[0-9]*/stat 2>/dev/null | awk -v s="$own" -v a=$$ -v b="$1" \'' +
    '{ pid = $1; sub(/^.*\\) /, "") } $1 != "Z" && $4 == s && pid != a && pid != b && $2 != b { print pid }\'; }',
];

export type Listing = { kind: "ps" } | { kind: "procfs"; folder: string };

const LISTING: Listing = process.platform === "linux" ? { kind: "procfs", folder: "/proc" } : { kind: "ps" };

export const supervisedBy = (listing: Listing) =>
  [
    "trap : HUP INT QUIT TERM",
    RUNS,
    ...(listing.kind === "ps" ? PS : procfs(listing.folder)),
    "( trap '' HUP INT QUIT TERM TSTP TTOU TTIN",
    "  self=$(exec sh -c 'echo $PPID')",
    '  while runs "$PPID"; do sleep 0.5; done',
    '  kill -KILL $(others "$self") $$ ) </dev/null >/dev/null 2>&1 &',
    "watcher=$!",
    '"$@"',
    "code=$?",
    "if kill -HUP $(others $watcher) 2>/dev/null; then",
    "  kill -TERM $(others $watcher) 2>/dev/null",
    "  sleep 0.1",
    "  kill -KILL $(others $watcher) 2>/dev/null",
    "fi",
    "kill -KILL $watcher 2>/dev/null",
    "exit $code",
  ].join("\n");

export const SUPERVISED = supervisedBy(LISTING);

export type PtyOptions = { line?: string; cwd: string; size: ScreenSize; onOutput: (chunk: Uint8Array) => void };

function userShell() {
  return process.env.SHELL || "/bin/sh";
}

export function startPty({ line, cwd, size, onOutput }: PtyOptions) {
  const command = line === undefined ? [userShell()] : [userShell(), "-c", line];
  const { COLUMNS: _columns, LINES: _lines, ...env } = userEnvironment();
  const drained = Promise.withResolvers<void>();
  const child = Bun.spawn(["/bin/bash", "-c", SUPERVISED, "bash", ...command], {
    cwd,
    env: { ...env, TERM: "xterm-256color" },
    terminal: {
      cols: size.columns,
      rows: size.rows,
      name: "xterm-256color",
      data: (_terminal, chunk) => onOutput(chunk),
      exit: () => drained.resolve(),
    },
  });
  const pty = child.terminal!;
  const end = () => {
    if (child.exitCode === null && child.signalCode === null) endSessionOf(child.pid);
  };
  const guard = restoreOnExit(end);

  async function ended(): Promise<ShellExit> {
    const code = await child.exited;
    await Promise.race([drained.promise, Bun.sleep(LAST_OUTPUT_WAIT_MS)]);
    guard[Symbol.dispose]();
    pty.close();
    return { code, signal: child.signalCode === null ? null : String(child.signalCode) };
  }

  return {
    ended: ended(),
    end,
    async front(): Promise<Front> {
      if (child.exitCode !== null) return { kind: "shell", running: [] };
      return frontOf(await foregroundListing(), child.pid);
    },
    write: (bytes: string | Uint8Array) => void (pty.closed || pty.write(bytes)),
    resize: ({ columns, rows }: ScreenSize) => void (pty.closed || pty.resize(columns, rows)),
    hidesTyping() {
      if (pty.closed) return false;
      const flags = pty.localFlags;
      const canonical = process.platform === "darwin" ? CANONICAL.darwin : CANONICAL.other;
      return (flags & ECHO) === 0 && (flags & canonical) !== 0;
    },
  };
}

export type Pty = ReturnType<typeof startPty>;

async function foregroundListing() {
  if (process.platform === "linux") {
    return procProcesses()
      .map((one) => `${one.pid} ${one.parent} ${one.group} ${one.foreground} ${one.command}`)
      .join("\n");
  }
  const listing = Bun.spawn(["ps", "-A", "-o", COLUMNS], { stdout: "pipe", stderr: "ignore" });
  return new Response(listing.stdout).text();
}

function sessionListing() {
  if (process.platform === "linux") {
    return procProcesses()
      .map((one) => `${one.pid} ${one.group} ${one.session}`)
      .join("\n");
  }
  return Bun.spawnSync(["ps", "-A", "-o", "pid=,pgid=,tty="]).stdout.toString();
}

function endSessionOf(leader: number) {
  const listed = sessionListing();
  const processes = listed.split("\n").map((line) => line.trim().split(/\s+/));
  const tty = processes.find(([pid]) => Number(pid) === leader)?.[2];
  if (tty === undefined || tty.startsWith("?")) return;
  const groups = processes.filter((one) => one[2] === tty).map(([, group]) => Number(group));
  endGroups([...new Set(groups)]);
}
