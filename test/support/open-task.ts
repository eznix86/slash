import { afterEach, expect } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openTaskStore } from "~/tasks/store.ts";
import { isAlive, killIfAlive, until } from "~test/support/background.ts";
import { writeInEveryFolder } from "~test/support/copies.ts";
import { createProject } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

export type Project = Awaited<ReturnType<typeof createProject>>;
export type Run = ReturnType<typeof startInTerminal>;
export type Size = { columns: number; rows: number };

const WIDE = { columns: 120, rows: 40 };

export function useProjects() {
  const projects: Project[] = [];
  afterEach(async () => {
    for (const project of projects.splice(0)) {
      for (const pid of hostPids(project)) killIfAlive(pid);
      await project.remove();
    }
  });
  return async () => {
    const project = await createProject();
    expect(project.home).toContain(tmpdir());
    await writeFile(join(project.folder, ".gitignore"), "go\n");
    projects.push(project);
    return project;
  };
}

export function hostPids(project: Project) {
  const file = join(project.home, "host-pids");
  return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").map(Number) : [];
}

export const store = (project: Project) => openTaskStore({ directory: project.home });
export const release = (project: Project, gate = "go") => writeInEveryFolder(project, gate);
export const ended = (project: Project, id = 1) => until(() => store(project).read(id)?.end);
export const hostsOver = (project: Project) => until(() => (hostPids(project).some(isAlive) ? undefined : true));
export const asked = (project: Project) => until(() => existsSync(join(project.folder, "requests")) || undefined);

export async function background(project: Project, script: string, env: Record<string, string> = {}, size = WIDE) {
  const started = startInTerminal(project, ["-b", "go"], { ...env, FAUX_SCRIPT: script }, size);
  expect(await started.child.exited).toBe(0);
}

export async function openFirst(project: Project, size = WIDE) {
  const run = startInTerminal(project, ["tasks"], {}, size);
  await run.shows("↑↓ select");
  run.type("\r");
  return run;
}

export async function shown(run: Run, part: string | RegExp) {
  await until(() => {
    const screen = run.display();
    return (typeof part === "string" ? screen.includes(part) : part.test(screen)) || undefined;
  });
  return run.display();
}

export function comparable(project: Project, screen: string) {
  return screen
    .replace(" · new session", "")
    .replace(/^\/ in [\s\S]*?alpha\/small/, "<first line>")
    .replaceAll(project.root, "<root>")
    .replace(/^[• ] (Working|Thinking).*$/gm, "<live $1>")
    .replace(/\d\S* · \d+ MB[\s\S]*?(?=\n\n)/g, "<figures>");
}
