import { endGroups, signalGroup } from "~/support/process-group.ts";
import { restoreOnExit } from "~/support/restore-on-exit.ts";
import { RUNS } from "~/support/shell-processes.ts";
import { zoneAtStart } from "~/support/zone.ts";

const LAST_OUTPUT_WAIT_MS = 200;
const INTERRUPT_WAIT_MS = 1000;

const ENDS_WITH_ITS_PARENT = [
  RUNS,
  '( while runs "$PPID" 2>/dev/null; do sleep 0.5; done; kill -KILL 0 ) </dev/null >/dev/null 2>&1 &',
  'exec "$@"',
].join("\n");

export type Wiring =
  { kind: "terminal"; columns: number; rows: number } | { kind: "pipes"; stdin: "inherit" | "ignore" };

export type ShellOptions = { wiring: Wiring; onOutput: (chunk: Uint8Array) => void };

export type ShellExit = { code: number; signal: string | null };

export type ShellProcess = {
  ended: Promise<ShellExit>;
  type: (keys: Uint8Array) => void;
  resize: (columns: number, rows: number) => void;
  interrupt: () => void;
};

export function startShell(line: string, { wiring, onOutput }: ShellOptions): ShellProcess {
  const command = [process.env.SHELL || "/bin/sh", "-c", line];
  const env = userEnvironment();
  switch (wiring.kind) {
    case "terminal": {
      const drained = Promise.withResolvers<void>();
      const child = Bun.spawn(command, {
        env,
        terminal: {
          cols: wiring.columns,
          rows: wiring.rows,
          name: process.env.TERM,
          data: (_terminal, chunk) => onOutput(chunk),
          exit: () => drained.resolve(),
        },
      });
      const pty = child.terminal!;
      return {
        ...supervised(child, drained.promise, () => pty.close()),
        type: (keys) => void (pty.closed || pty.write(keys)),
        resize: (columns, rows) => void (pty.closed || pty.resize(columns, rows)),
      };
    }
    case "pipes": {
      const child = Bun.spawn(["/bin/bash", "-c", ENDS_WITH_ITS_PARENT, "bash", ...command], {
        env,
        stdin: wiring.stdin,
        stdout: "pipe",
        stderr: "pipe",
        detached: true,
      });
      const readers = [child.stdout, child.stderr].map((stream) => stream.getReader());
      const drained = Promise.all(
        readers.map(async (reader) => {
          for (let part = await reader.read(); !part.done; part = await reader.read()) onOutput(part.value);
        }),
      );
      const stopReading = () => readers.forEach((reader) => void reader.cancel().catch(() => {}));
      return { ...supervised(child, drained, stopReading), type() {}, resize() {} };
    }
  }
}

function supervised(child: Bun.Subprocess, drained: Promise<unknown>, close: () => void) {
  const guard = restoreOnExit(() => endGroups([child.pid]));
  let escalation: Timer | undefined;

  async function end(): Promise<ShellExit> {
    const code = await child.exited;
    clearTimeout(escalation);
    const lastOutput = () => Promise.race([drained, Bun.sleep(LAST_OUTPUT_WAIT_MS)]);
    await lastOutput();
    guard[Symbol.dispose]();
    await lastOutput();
    close();
    return { code, signal: child.signalCode === null ? null : String(child.signalCode) };
  }

  return {
    ended: end(),
    interrupt() {
      signalGroup(child.pid, "SIGINT");
      escalation ??= setTimeout(() => endGroups([child.pid]), INTERRUPT_WAIT_MS);
    },
  };
}

export function userEnvironment() {
  const { TZ: _zoneOfTheMac, ...env } = process.env;
  return zoneAtStart.TZ === undefined ? env : { ...env, TZ: zoneAtStart.TZ };
}
