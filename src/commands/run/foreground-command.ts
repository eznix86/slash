import { type ShellExit, type ShellProcess, startShell, type Wiring } from "~/agent/shell/process.ts";
import { ranCommand } from "~/agent/shell/ran.ts";
import { createTranscription } from "~/console/rendering/transcription.ts";
import type { Terminal } from "~/console/terminal.ts";
import { restoreOnExit } from "~/support/restore-on-exit.ts";

const CTRL_C = 0x03;
const KITTY_CTRL_C = "\x1b[99;5u";
const STOPPED_WITHIN_MS = 2000;

function wasStoppedByCtrlC({ code, signal }: ShellExit, ctrlCAt: number | undefined) {
  if (ctrlCAt === undefined) return false;
  return signal === "SIGINT" || code === 130 || performance.now() - ctrlCAt < STOPPED_WITHIN_MS;
}

export async function runInForeground(terminal: Terminal, command: string) {
  const isOnTerminal = process.stdin.isTTY === true && process.stdout.isTTY === true;
  const shownOn = isOnTerminal ? process.stdout : process.stderr;
  const written = createTranscription();
  const size = () => ({ columns: process.stdout.columns || 80, rows: process.stdout.rows || 24 });
  const wiring: Wiring = isOnTerminal ? { kind: "terminal", ...size() } : { kind: "pipes", stdin: "inherit" };
  let shell: ShellProcess | undefined;
  let ctrlCAt: number | undefined;

  const interrupt = () => {
    ctrlCAt = performance.now();
    shell?.interrupt();
  };
  const forward = (keys: Uint8Array) => {
    const bytes = Buffer.from(keys);
    if (bytes.includes(CTRL_C) || bytes.includes(KITTY_CTRL_C)) ctrlCAt = performance.now();
    shell?.type(keys);
  };
  const resize = () => shell?.resize(size().columns, size().rows);

  terminal.rest();
  const startedAt = performance.now();
  process.on("SIGINT", interrupt);
  process.stdout.on("resize", resize);
  try {
    using _shown = restoreOnExit(() =>
      shownOn.write(`${isOnTerminal ? written.restoring() : ""}${written.isMidLine() ? "\n" : ""}`),
    );
    shell = startShell(command, {
      wiring,
      onOutput(chunk) {
        written.write(chunk);
        shownOn.write(chunk);
      },
    });
    using _keys = terminal.lend(isOnTerminal ? forward : undefined);
    const exit = await shell.ended;
    return ranCommand({ command, exit, isStopped: wasStoppedByCtrlC(exit, ctrlCAt), startedAt }, written);
  } finally {
    process.off("SIGINT", interrupt);
    process.stdout.off("resize", resize);
  }
}
