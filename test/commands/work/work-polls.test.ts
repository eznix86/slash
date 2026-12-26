import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Conversation } from "~/agent/conversation.ts";
import type { App } from "~/app.ts";
import { createWork } from "~/commands/work/work.ts";
import { until } from "~test/support/background.ts";

test("the steps of the subagents are asked for only while a view is open", async () => {
  const directory = await mkdtemp(join(tmpdir(), "pi-work-"));
  let isViewing = false;
  let polls = 0;
  let asked = 0;
  const conversation = {
    subagents: async () => (polls++, []),
    subagentSteps: async () => (asked++, []),
    status: async () => ({ jobs: [], schedules: { isTicking: false, active: [] } }),
  } as unknown as Conversation;
  const app = {
    home: { directory },
    terminal: { isInteractive: true, isViewing: () => isViewing, repaintWork: () => {} },
  } as unknown as App;

  try {
    using _work = createWork(app, { conversation, place: { kind: "folder", cwd: directory } as never });
    await until(() => (polls > 1 ? true : undefined));
    expect(asked).toBe(0);
    isViewing = true;
    await until(() => (asked > 0 ? true : undefined));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
