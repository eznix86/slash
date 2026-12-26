import { afterEach, beforeEach, expect, test } from "bun:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { endThenGather } from "~/agent/jobs/job-phases.ts";
import type { Jobs } from "~/agent/jobs/jobs.ts";
import { jobLogs } from "~/agent/jobs/logs.ts";
import { createSlots } from "~/agent/subagents/slots.ts";

let folder: string;
beforeEach(async () => (folder = await mkdtemp(join(tmpdir(), "pi-jobs-"))));
afterEach(() => rm(folder, { recursive: true, force: true }));

test("a subagent that only has its report left to tell holds no place", async () => {
  const job = { id: 1, kind: "agent", task: 7, call: 3, title: "look", startedAt: 0, state: { kind: "running" } };
  const doc = { next: 2, jobs: [job], slots: [7, 8] } as unknown as Jobs;
  const tx = { doc: async () => doc };
  const runtime = {
    taskId: 7,
    conversationId: 1,
    now: () => 0,
    commit: async (change: (given: typeof tx) => Promise<unknown>) => void (await change(tx)),
  };

  await endThenGather(1, { kind: "reported", report: "done" }, runtime as never, context);

  expect(doc.slots as number[]).toEqual([8]);
});

test("places that could not be read are read again", async () => {
  let reads = 0;
  const takeSlot = createSlots<string>(1, async () => {
    if (++reads === 1) throw new Error("aborted");
    return [];
  });

  await expect(takeSlot("first", context, async () => {})).rejects.toThrow("aborted");
  using _second = await takeSlot("second", context, async () => {});
  expect(reads).toBe(2);
});

test("a log is limited by its bytes and no character is cut", async () => {
  const logs = jobLogs(folder);
  const size = async () => (await stat(join(folder, "jobs", "1.log"))).size;

  logs.append(1, "€".repeat(32 * 1024));

  expect(await size()).toBeLessThanOrEqual(32 * 1024);
  expect(logs.tail(1, { lines: 1, characters: 100_000 })).not.toContain("\uFFFD");
  const kept = await size();
  logs.append(1, "more");
  expect(await size()).toBe(kept + 4);
});
