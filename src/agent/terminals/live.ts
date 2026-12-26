import type { ShellExit } from "~/agent/shell/process.ts";

export type TerminalState = { kind: "running" } | { kind: "ended"; exit: ShellExit };

export const endOf = ({ code, signal }: ShellExit) => (signal ? `signal ${signal}` : `exit ${code}`);

export function createTerminalChanges() {
  let change = Promise.withResolvers<void>();
  return {
    notify() {
      change.resolve();
      change = Promise.withResolvers();
    },
    within: (milliseconds: number) => Promise.race([change.promise, Bun.sleep(milliseconds)]),
  };
}

export type Changes = ReturnType<typeof createTerminalChanges>;
