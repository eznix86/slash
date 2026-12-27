import { afterEach, beforeEach, expect } from "bun:test";
import { join } from "node:path";
import { createProject } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

export const fauxCli = join(import.meta.dir, "faux-cli.ts");
export const HELP = "enter send · tab send after the answer · esc close";

export let project: Awaited<ReturnType<typeof createProject>>;
beforeEach(async () => {
  project = await createProject();
  await Bun.write(join(project.folder, ".gitignore"), "go\n");
});
afterEach(() => project.remove());

export function start(script: string, args = ["go"]) {
  return startInTerminal(project, args, { FAUX_SCRIPT: script });
}

export const release = () => Bun.write(join(project.folder, "go"), "");
export const count = (text: string, part: string) => text.split(part).length - 1;

export async function finished(run: ReturnType<typeof start>, code = 0) {
  expect(await run.child.exited).toBe(code);
  return run.display();
}

export async function openLine(run: ReturnType<typeof start>, text = "", times = 1) {
  run.type("/");
  await run.shows(HELP, times);
  run.type(text);
}
