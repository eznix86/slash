import { afterEach, beforeEach, expect } from "bun:test";
import { join } from "node:path";
import { createProject } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

export const fauxCli = join(import.meta.dir, "faux-cli.ts");
export const CTRL_O = "\x0f";

export let project: Awaited<ReturnType<typeof createProject>>;
beforeEach(async () => {
  project = await createProject();
});
afterEach(() => project.remove());

export function start(script: string, args = ["go"]) {
  return startInTerminal(project, args, { FAUX_SCRIPT: script });
}

export async function showDetails(showDetails = true) {
  await Bun.write(join(project.home, "settings.json"), JSON.stringify({ showDetails }));
}

export async function finished(run: ReturnType<typeof start>) {
  expect(await run.child.exited).toBe(0);
  return run.display();
}

export const count = (text: string, part: string) => text.split(part).length - 1;
