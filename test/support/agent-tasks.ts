import { afterEach, beforeEach } from "bun:test";
import { join } from "node:path";
import { lastExchangeOf } from "~/sessions/session-summary.ts";
import { isAlive, until } from "~test/support/background.ts";
import { hostPids, store } from "~test/support/open-task.ts";
import { createProject, finished } from "~test/support/project.ts";

const cli = join(import.meta.dir, "tasks-cli.ts");

export type Call = [name: string, args: object];

export const doing = (...calls: Call[]) => `do ${JSON.stringify(calls)}`;
export const task = (action: string, args: object = {}): Call => ["task", { action, ...args }];
export const startOf = (prompt: string, args: object = {}) => task("start", { title: prompt, prompt, ...args });

export function useAgentTasks() {
  let project: Awaited<ReturnType<typeof createProject>>;
  beforeEach(async () => (project = await createProject({ command: [process.execPath, cli] })));
  afterEach(async () => {
    for (const pid of hostPids(project)) if (isAlive(pid)) process.kill(pid, "SIGKILL");
    await project.remove();
  });

  return {
    project: () => project,
    records: () => store(project).list().reverse(),
    ended: (id: number) => until(() => store(project).read(id)?.end),
    answerOf: (id: number) => lastExchangeOf(store(project).read(id)!.session).at(-1)?.text,
    ran(args: string[], env: Record<string, string> = {}, cwd = project.folder) {
      const child = Bun.spawn([...project.command, ...args], {
        cwd,
        env: { ...project.env(""), ...env },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      });
      return finished(child);
    },
  };
}
