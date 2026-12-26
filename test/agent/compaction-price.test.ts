import { expect, test } from "bun:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import type { EntryId } from "@earendil-works/pi-durable";
import { createCompactor } from "~/agent/compactor.ts";

const entry = (id: number) => id as EntryId;

test("the price of a summary goes to the compaction that it paid for, not to the first one asked", async () => {
  const entries = [{ id: entry(1) }, { id: entry(5) }];
  const root = {
    watch: async () => ({ value: { entries }, stop: async () => {} }),
    context: async () => ({ head: undefined, entries: [], messages: [] }),
  };
  const compactor = createCompactor({ root: () => root } as unknown as Parameters<typeof createCompactor>[0]);
  entries.push({ id: entry(9) });
  await compactor.summarized(0.5);
  expect(await compactor.measured(entry(1), entry(5), context)).toEqual({});
  expect(await compactor.measured(entry(9), entry(12), context)).toEqual({ cost: 0.5 });
  expect(await compactor.measured(entry(9), entry(12), context)).toEqual({ cost: 0.5 });
});
