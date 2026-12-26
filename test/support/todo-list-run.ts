import { expect } from "bun:test";
import { join } from "node:path";
import { folderName } from "~/sessions/folder.ts";
import { openTodoList } from "~/todos/store.ts";
import type { createProject } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

export const HELP = "space check · a add";

export function todosOf(project: () => Awaited<ReturnType<typeof createProject>>) {
  const list = () => openTodoList(join(project().home, folderName(project().folder)));
  const saved = async () => (await list().load()).items.map(({ text, state }) => `${state} ${text}`);

  async function add(...texts: string[]) {
    await project().run("report", ["todos"]);
    await list().change(
      texts.map((text) => ({ kind: "add" as const, text })),
      { by: "user" },
    );
  }

  async function open(args = ["todos"]) {
    const run = startInTerminal(project(), args, { FAUX_SCRIPT: "chat" });
    await run.shows(HELP);
    return {
      ...run,
      async press(keys: string, shown: string) {
        const from = run.raw().length;
        run.type(keys);
        while (!Bun.stripANSI(run.raw().slice(from)).includes(shown)) await Bun.sleep(20);
      },
      async close() {
        run.type("\x1b");
        expect(await run.child.exited).toBe(0);
      },
    };
  }

  async function until(expected: string[]) {
    while (!Bun.deepEquals(await saved(), expected)) await Bun.sleep(20);
  }

  return { list, saved, add, open, until };
}
