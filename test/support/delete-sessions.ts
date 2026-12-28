import { afterEach, beforeEach, expect } from "bun:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { folderName } from "~/sessions/folder.ts";
import { createProject } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

export const AGAIN = "press x again to delete";

type Project = Awaited<ReturnType<typeof createProject>>;

export function useSessions() {
  let project: Project;
  beforeEach(async () => {
    project = await createProject();
    expect(project.env("report").SLASH_HOME).toBe(project.home);
    expect(project.home).toContain(tmpdir());
  });
  afterEach(() => project.remove());

  const directory = () => join(project.home, folderName(project.folder));

  async function sessions(...prompts: string[]) {
    for (const prompt of prompts) await project.run("report", ["new", prompt]);
    return (await project.sessions()).sort();
  }

  async function left() {
    return (await project.sessions()).filter((name) => !name.startsWith(".")).sort();
  }

  async function listing(args = ["sessions"], env: Record<string, string> = {}) {
    const run = startInTerminal(project, args, env);
    await run.shows("Sessions\r\n");
    await run.shows("esc cancel");
    return run;
  }

  return { project: () => project, directory, sessions, left, listing };
}

type Run = ReturnType<typeof startInTerminal>;

export async function press(run: Run, ...keys: string[]) {
  for (const key of keys) {
    run.type(key);
    await Bun.sleep(250);
  }
}

export async function close(run: Run) {
  run.type("\x1b");
  await run.child.exited;
}
