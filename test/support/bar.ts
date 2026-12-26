import { afterEach, beforeEach } from "bun:test";
import { join } from "node:path";
import { isAlive, until } from "~test/support/background.ts";
import { endStarted } from "~test/support/jobs.ts";
import { writeInEveryFolder } from "~test/support/copies.ts";
import { createProject } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

const cli = join(import.meta.dir, "bar-cli.ts");

export const DOWN = "\x1b[B";
export const ESC = "\x1b";

export type Step = { gate?: string; calls?: [name: string, args: object][]; text?: string };

export const command = (line: string) => ["bash", { command: line, background: true }] as [string, object];

export const subagent = (task: string, background = true) =>
  ["agent", { kind: "worker", title: task, task, background }] as [string, object];

export const gated = (name = "go") =>
  `echo $$ > pids; echo $$ >> pids; echo log-line; while [ ! -f ${name} ] && [ $SECONDS -lt 40 ]; do sleep 0.05; done; echo went`;

export const BAR_CLI = `"${process.execPath}" "${cli}"`;

export function useBar() {
  let project: Awaited<ReturnType<typeof createProject>>;
  const started: ReturnType<typeof startInTerminal>[] = [];
  beforeEach(async () => (project = await createProject({ command: [process.execPath, cli] })));
  afterEach(async () => {
    for (const { child } of started.splice(0)) if (child.exitCode === null) child.kill("SIGKILL");
    endStarted(project);
    await project.remove();
  });

  function watched(run: ReturnType<typeof startInTerminal>) {
    started.push(run);
    return {
      ...run,
      shown: (part: string | RegExp | ((screen: string) => boolean)) =>
        until(() => {
          const screen = run.display();
          const isThere =
            typeof part === "function"
              ? part(screen)
              : typeof part === "string"
                ? screen.includes(part)
                : part.test(screen);
          return isThere ? screen : undefined;
        }).catch(() => {
          throw new Error(`Never showed ${part}:\n${run.display()}`);
        }),
    };
  }

  return {
    project: () => project,
    open: (gate: string) => writeInEveryFolder(project, gate),
    isRunning: (pid: number) => isAlive(pid),
    start(args: string[], steps: Step[], env: Record<string, string> = {}) {
      return watched(startInTerminal(project, args, { STEPS: JSON.stringify(steps), JOB_CONTROL: "off", ...env }));
    },
    shell(steps: Step[]) {
      const command = ["bash", "--norc", "--noprofile", "-i"];
      const env = { STEPS: JSON.stringify(steps), PS1: "$ " };
      return watched(startInTerminal({ ...project, command }, [], env));
    },
  };
}
