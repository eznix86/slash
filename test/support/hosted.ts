import { existsSync } from "node:fs";
import { join } from "node:path";
import { isAlive, until } from "~test/support/background.ts";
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
  const file = Bun.file(join(project.folder, "pids"));
  return until(async () => {
    const lines = (await file.exists()) ? (await file.text()).trim().split("\n") : [];
    return lines.length === 2 ? Number(lines[0]) : undefined;
  });
}

export const allEnd = (...pids: number[]) => until(() => (pids.some(isAlive) ? undefined : true), 4000);
