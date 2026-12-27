import { RUNS } from "~/support/shell-processes.ts";

const WATCHER = [
  RUNS,
  '( while runs "$PPID" && runs "$$"; do sleep 0.5; done; runs "$$" && kill -KILL 0 ) </dev/null >/dev/null 2>&1 &',
].join("\n");

export function endedWithUs(command: string | readonly string[]) {
  const isLine = typeof command === "string";
  const script = `${WATCHER}\nexec ${isLine ? '/bin/bash -c "$1"' : '"$@"'}`;
  return ["/bin/bash", "-p", "-c", script, "bash", ...(isLine ? [command] : command)];
}
