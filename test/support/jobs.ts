import { inAnyFolder } from "~test/support/copies.ts";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isAlive, until } from "~test/support/background.ts";
import { createProject } from "~test/support/project.ts";

export const jobsCli = join(import.meta.dir, "jobs-cli.ts");

export type Project = Awaited<ReturnType<typeof createProject>>;

export function calls(...list: [name: string, args: object][]) {
  return { JOB_CALLS: JSON.stringify(list) };
}

export const bash = (command: string, options: object = {}) =>
  ["bash", { command, background: true, ...options }] as [string, object];

export const agent = (task: string) =>
  ["agent", { kind: "explore", title: task, task, background: true }] as [string, object];

export const createJobsProject = () => createProject({ command: [process.execPath, jobsCli] });

export function pidsIn(project: Project, file = "pids") {
  const path = inAnyFolder(project, file);
  return path ? readFileSync(path, "utf8").trim().split("\n").map(Number) : [];
}

export const gone = (pids: number[]) => until(() => (pids.some(isAlive) ? undefined : true));

export function heardIn({ folder }: Project) {
  const path = join(folder, "heard");
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .slice(0, -1)
    .map((line) => JSON.parse(line) as string[]);
}

export function endStarted(project: Project) {
  for (const pid of [...pidsIn(project), ...pidsIn(project, "../home/host-pids")]) {
    if (isAlive(pid)) process.kill(pid, "SIGKILL");
  }
}
