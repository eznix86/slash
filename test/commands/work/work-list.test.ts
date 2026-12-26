import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { App } from "~/app.ts";
import { openWorkList } from "~/commands/work/list.ts";
import { EMPTY } from "~/commands/work/snapshot.ts";
import type { Work } from "~/commands/work/work.ts";
import type { TaskSource } from "~/console/prompts/task-list.ts";
import { openTaskStore } from "~/tasks/store.ts";
import { until } from "~test/support/background.ts";

test("a list that cannot be read again after a removal stays as it was", async () => {
  const directory = await mkdtemp(join(tmpdir(), "slash-work-list-"));
  const store = openTaskStore({ directory });
  let reads = 0;
  let source!: TaskSource;
  const work = {
    snapshot: () => ({ ...EMPTY, own: {} }),
    conversation: { stopJobs: async () => [] },
    tasks: () => ({
      ...store,
      list() {
        reads++;
        throw new Error("unreadable");
      },
    }),
  } as unknown as Work;
  const app = {
    terminal: { look() {}, pages: { list: (given: TaskSource) => ((source = given), {}) } },
  } as unknown as App;

  try {
    openWorkList(app, work);
    source.confirm({ kind: "command", job: 1 });
    await until(() => (reads > 0 ? true : undefined));
    await Bun.sleep(0);
    expect(source.problem()).toBeUndefined();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
