import { expect, test } from "bun:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import type { Conversation, ConversationId, Harness, TaskId } from "@earendil-works/pi-durable";
import { JobsDoc } from "~/agent/jobs/jobs.ts";
import { createStepReader } from "~/agent/subagents/progress.ts";
import { runningSubagents } from "~/agent/subagents/running.ts";

const id = <T>(number: number) => number as T;

function harnessWith({ slots, agentJobs }: { slots: number[]; agentJobs: number[] }) {
  const card = { kind: "explore", title: "look", startedAt: 0 };
  const jobs = agentJobs.map((task) => ({ kind: "agent", task, state: { kind: "running" } }));
  const tx = {
    task: async () => ({ state: { status: "running" } }),
    scanConversations: async ({ ownerTaskId }: { ownerTaskId: number }) => ({ items: [{ id: ownerTaskId + 100 }] }),
  };
  return {
    snapshot: async (doc: unknown) => (doc === JobsDoc ? { jobs, slots } : card),
    commit: async (work: (given: typeof tx) => unknown) => work(tx),
    conversation: async () => ({
      agent: async () => ({ model: { modelId: "small" } }),
      entries: () => Promise.reject(new Error("The transcript was read")),
    }),
  } as unknown as Harness;
}

test("the subagents are counted without reading their transcripts, and one without a place waits", async () => {
  const harness = harnessWith({ slots: [1], agentJobs: [1, 2] });

  const running = await runningSubagents(harness, id<ConversationId>(0), context);

  expect(running.map(({ id, isWaiting }) => [id, isWaiting])).toEqual([
    [101, false],
    [102, true],
  ]);
});

test("the steps of a subagent are read from where the last read ended", async () => {
  const call = (entry: number, tool: string) => ({
    id: entry,
    model: [{ role: "assistant", content: [{ type: "toolCall", id: tool, name: "bash", arguments: {} }] }],
  });
  const stored = [call(3, "a")];
  const asked: (number | undefined)[] = [];
  const conversation = {
    id: id<TaskId>(9),
    entries: async ({ minEntryId = 0 }: { minEntryId?: number }) => {
      asked.push(minEntryId || undefined);
      return { items: stored.filter((entry) => entry.id >= minEntryId) };
    },
  } as unknown as Conversation;
  const read = createStepReader();

  expect((await read(conversation, undefined, context)).steps).toBe(1);
  stored.push(call(5, "b"));
  expect((await read(conversation, undefined, context)).steps).toBe(2);
  expect(asked).toEqual([undefined, 3]);
});
