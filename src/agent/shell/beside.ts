import { type ShellProcess, startShell } from "~/agent/shell/process.ts";
import { ranCommand } from "~/agent/shell/ran.ts";
import { createTranscription } from "~/console/rendering/transcription.ts";
import type { Terminal } from "~/console/terminal.ts";
import { asTyped, type Ran } from "~/support/user-command.ts";

export const MOST_BESIDE = 5;

type Running = { command: string; shell: ShellProcess; isStopped: boolean; over: Promise<void> };

export function createBeside(terminal: Terminal) {
  const running = new Set<Running>();
  const waiting: Ran[] = [];
  let listener: ((ran: Ran) => void) | undefined;
  let change = Promise.withResolvers<void>();

  const show = () => terminal.showBeside([...running].map(({ command }) => command));

  function deliver(ran: Ran) {
    if (listener) listener(ran);
    else waiting.push(ran);
  }

  function start(command: string) {
    if (running.size >= MOST_BESIDE) {
      terminal.verbatim(`${MOST_BESIDE} commands of yours already run. Not started: ${asTyped(command)}`);
      return;
    }
    const written = createTranscription();
    const startedAt = performance.now();
    const onOutput = (chunk: Uint8Array) => written.write(chunk);
    const shell = startShell(command, { wiring: { kind: "pipes", stdin: "ignore" }, onOutput });
    const one: Running = { command, shell, isStopped: false, over: Promise.resolve() };
    one.over = shell.ended.then((exit) => {
      running.delete(one);
      show();
      const ran = ranCommand({ command, exit, isStopped: one.isStopped, startedAt }, written);
      terminal.showRan(ran, "with output");
      deliver(ran);
      change.resolve();
      change = Promise.withResolvers();
    });
    running.add(one);
    show();
  }

  return {
    start,
    count: () => running.size,
    changed: () => change.promise,
    listen(onRan: (ran: Ran) => void): Disposable {
      listener = onRan;
      for (const ran of waiting.splice(0)) onRan(ran);
      return { [Symbol.dispose]: () => void (listener = undefined) };
    },
    take: () => waiting.splice(0),
    async stop() {
      for (const one of running) {
        one.isStopped = true;
        one.shell.interrupt();
      }
      await Promise.all([...running].map((one) => one.over));
    },
    async allEnded() {
      while (running.size > 0) await change.promise;
    },
  };
}

export type Beside = ReturnType<typeof createBeside>;
