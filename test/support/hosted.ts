import { existsSync } from "node:fs";
import { join } from "node:path";
import { isAlive, until } from "~test/support/background.ts";
import { inAnyFolder } from "~test/support/copies.ts";
import type { Project } from "~test/support/open-task.ts";
import { startInTerminal } from "~test/support/terminal.ts";

export const CTRL_B = "\x02";
export const CTRL_C = "\x03";
export const ESCAPE = "\x1b";

export const faultyCli = join(import.meta.dir, "faulty-cli.ts");

export const appears = (project: Project, file: string) =>
  until(() => existsSync(join(project.folder, file)) || undefined);

export function start(project: Project, script: string, args = ["go"], env: Record<string, string> = {}) {
  return startInTerminal(project, args, { ...env, FAUX_SCRIPT: script });
}

export async function commandPid(project: Project) {
  return until(async () => {
    const file = inAnyFolder(project, "pids");
    const lines = file ? (await Bun.file(file).text()).trim().split("\n") : [];
    return lines.length === 2 ? Number(lines[0]) : undefined;
  });
}

export const allEnd = (...pids: number[]) => until(() => (pids.some(isAlive) ? undefined : true), 4000);
