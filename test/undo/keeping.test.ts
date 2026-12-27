import { expect, setDefaultTimeout, test } from "bun:test";
import type { HooksOf, ToolTask } from "@earendil-works/pi-durable";
import { systemClock } from "~/support/clock.ts";
import { keepForUndo } from "~/agent/undo-keeping.ts";
import type { ConversationStatus } from "~/agent/jobs/status.ts";
import { listUndo } from "~/undo/restore.ts";
import { openHistory } from "~/undo/history.ts";
import { freshProjectForEachTest, project, put, read, store, undo } from "~test/support/undo.ts";

freshProjectForEachTest();

setDefaultTimeout(20_000);

const quiet: ConversationStatus = { jobs: [], isRunning: false, isTelling: false, schedules: [] as never };

test("the run stays open while the result of a command that ended is still to be told", async () => {
  await put("a.txt", "0");
  const asked = Promise.withResolvers<void>();
  const told = Promise.withResolvers<ConversationStatus>();
  const ended = Promise.withResolvers<void>();
  const kept = keepForUndo({
    session: `${project.home}/project/session`,
    folder: project.folder,
    isGlobal: false,
    warn: console.error,
    clock: systemClock,
    env: () => undefined as never,
    root: () => ({ waitForIdle: async () => {} }) as never,
    jobs: () => ({
      async status(after) {
        if (after === undefined) return { ...quiet, isTelling: true };
        asked.resolve();
        return told.promise;
      },
    }),
  });
  await kept.beforePrompt("start a command");
  const done = await kept.working("command:1");
  await put("a.txt", "by the command");
  done();
  kept.afterPrompt();
  const closed = async () => {
    while ((await openHistory(store()).read()).runs.length === 0) await Bun.sleep(5);
    ended.resolve();
  };
  const watching = closed();
  const first = await Promise.race([asked.promise.then(() => "waits"), ended.promise.then(() => "closed")]);
  expect(first).toBe("waits");

  const reacting = await kept.working("tool");
  await put("a.txt", "by the answer");
  reacting();
  told.resolve(quiet);
  await watching;
  expect((await openHistory(store()).read()).runs).toHaveLength(1);
  await undo();
  expect(await read("a.txt")).toBe("0");
});

async function changesKept(name: string, args: Record<string, unknown>) {
  await put("a.txt", "0");
  const idle = Promise.withResolvers<void>();
  const kept = keepForUndo({
    session: `${project.home}/project/session`,
    folder: project.folder,
    isGlobal: false,
    warn: console.error,
    clock: systemClock,
    env: () => ({ absolutePath: async () => ({ ok: true, value: `${project.folder}/a.txt` }) }) as never,
    root: () => ({ waitForIdle: () => idle.promise }) as never,
    jobs: () => ({ status: async () => quiet }),
  });
  await kept.beforePrompt("change a.txt");
  const { beforeTool, afterTool } = kept.hooks[0]!.handlers as Partial<HooksOf<typeof ToolTask>>;
  const call = { id: "1", name, arguments: args } as never;
  const api = { conversationId: 1, agent: async () => ({ cwd: project.folder }) } as never;
  await beforeTool!(call, api, undefined as never);
  await put("a.txt", "changed");
  await afterTool!(call, undefined as never, api, undefined as never);
  idle.resolve();
  await kept.end();
  const { offers } = await listUndo(store(), project.folder);
  return offers.undo?.findings.map(({ kind }) => kind) ?? [];
}

test("a save of yours during a write on a machine is not taken for the change of the agent", async () => {
  expect(await changesKept("write", { path: "a.txt", content: "x", machine: "web1" })).not.toContain("ready");
});

test("what is typed in a terminal can be undone", async () => {
  expect(await changesKept("terminal", { action: "type", id: "t1", text: "make\n" })).toContain("ready");
});
