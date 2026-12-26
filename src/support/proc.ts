import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const STAT = /\) (\S) (-?\d+) (-?\d+) (-?\d+) (-?\d+) (-?\d+) [^)]*$/;

export type ProcProcess = {
  pid: number;
  parent: number;
  group: number;
  session: number;
  terminal: number;
  foreground: number;
  command: string;
};

export function procProcesses(procfs = "/proc") {
  return readdirSync(procfs)
    .filter((name) => /^\d+$/.test(name))
    .flatMap((name) => procProcess(join(procfs, name), Number(name)) ?? []);
}

function procProcess(folder: string, pid: number): ProcProcess | undefined {
  try {
    const stat = readFileSync(join(folder, "stat"), "utf8");
    const found = STAT.exec(stat);
    if (!found) return undefined;
    const [, state, parent, group, session, terminal, foreground] = found;
    if (state === "Z") return undefined;
    const words = readFileSync(join(folder, "cmdline"), "utf8").replace(/[\0\s]+/g, " ");
    const command = words.trim() || `[${stat.slice(stat.indexOf("(") + 1, stat.lastIndexOf(")"))}]`;
    return {
      pid,
      parent: Number(parent),
      group: Number(group),
      session: Number(session),
      terminal: Number(terminal),
      foreground: Number(foreground),
      command,
    };
  } catch {
    return undefined;
  }
}
