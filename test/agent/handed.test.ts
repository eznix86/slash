import { expect, test } from "bun:test";
import { commandStarts } from "~/agent/jobs/command-job.ts";
import { createInspections } from "~/agent/questions/inspections.ts";

test("a command that got no job keeps its check after the install", async () => {
  const before = [{ folder: "/nowhere/someone", manager: "npm", keys: [] }];
  const memos = new Map<string, unknown>([["slash.inspection", { held: null, before, sources: [] }]]);
  const api = {
    memo: async (name: string, ...given: unknown[]) => {
      if (given.length === 2) memos.set(name, given[0]);
      return memos.get(name);
    },
    commit: async () => undefined,
  };
  const inspections = createInspections({ guard: undefined, harness: () => ({}) as never, warn: () => {} });
  const starts = commandStarts({} as never, inspections);
  const started = starts.startCommand({ command: "npm ci", isEndless: false }, api as never, {} as never);
  await expect(started).rejects.toThrow("already run in the background");
  expect(memos.has("slash.inspection.handed")).toBe(false);
});
