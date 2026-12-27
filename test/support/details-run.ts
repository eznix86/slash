import { afterEach, beforeEach, expect } from "bun:test";
import { join } from "node:path";
import { until } from "~test/support/background.ts";
import { createProject } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

export const fauxCli = join(import.meta.dir, "faux-cli.ts");
export const CTRL_O = "\x0f";

export let project: Awaited<ReturnType<typeof createProject>>;
beforeEach(async () => {
  project = await createProject();
});
afterEach(() => project.remove());

export function start(script: string, args = ["go"], size?: { columns: number; rows: number }) {
  return startInTerminal(project, args, { FAUX_SCRIPT: script }, size);
}

export async function showDetails(showDetails = true) {
  await Bun.write(join(project.home, "settings.json"), JSON.stringify({ showDetails }));
}

export async function finished(run: ReturnType<typeof start>) {
  expect(await run.child.exited).toBe(0);
  return run.display();
}

export const count = (text: string, part: string) => text.split(part).length - 1;

export async function paged(script: string, last: string, size?: { columns: number; rows: number }) {
  const run = start(script, ["-i", "go"], size);
  await run.shows("Ask anything");
  run.type(CTRL_O);
  await until(() => (run.display().startsWith("Details") && run.display().includes(last)) || undefined);
  const page = run.display();
  run.type(CTRL_O);
  await until(() => !run.display().startsWith("Details") || undefined);
  run.type("\x04");
  expect(await run.child.exited).toBe(0);
  return page;
}
