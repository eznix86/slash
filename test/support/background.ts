import { afterEach, beforeEach, expect } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hasCode } from "~/support/files.ts";
import { openTaskStore } from "~/tasks/store.ts";
import { inAnyFolder, writeInEveryFolder } from "~test/support/copies.ts";
import { createProject } from "~test/support/project.ts";

type Project = Awaited<ReturnType<typeof createProject>>;

export function useBackground() {
  let project: Project;
  beforeEach(async () => {
    project = await createProject();
    expect(project.home).toContain(tmpdir());
  });
  afterEach(async () => {
    for (const pid of hostPids()) killIfAlive(pid);
    await project.remove();
  });

  const store = () => openTaskStore({ directory: project.home });
  const inProject = (name: string) => join(project.folder, name);

  function hostPids() {
    const file = join(project.home, "host-pids");
    return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").map(Number) : [];
  }

  return {
    project: () => project,
    store,
    hostPids,
    release: () => writeInEveryFolder(project, "go"),
    start: (script: string, ...words: string[]) => project.run(script, ["-b", ...(words.length ? words : ["go"])]),
    tasks: (...args: string[]) => project.run("report", ["tasks", ...args]),
    asked: () => until(() => existsSync(inProject("requests")) || undefined),
    ended: (id: number) => until(() => store().read(id)?.end),
    async commandPids() {
      return until(() => {
        const file = inAnyFolder(project, "pids");
        const lines = file ? readFileSync(file, "utf8").trim().split("\n") : [];
        return lines.length === 2 ? lines.map(Number) : undefined;
      });
    },
  };
}

export function isAlive(pid: number) {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}

export function killIfAlive(pid: number, signal: NodeJS.Signals = "SIGKILL") {
  try {
    process.kill(pid, signal);
  } catch (error) {
    if (!hasCode(error, "ESRCH")) throw error;
  }
}

export async function until<T>(read: () => Promise<T | undefined> | T | undefined, milliseconds = 8000) {
  const deadline = performance.now() + milliseconds;
  for (;;) {
    const value = await read();
    if (value !== undefined) return value;
    if (performance.now() > deadline) throw new Error("Gave up waiting");
    await Bun.sleep(10);
  }
}
