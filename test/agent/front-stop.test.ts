import { expect, test } from "bun:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import type { TaskId } from "@earendil-works/pi-durable";
import { frontCalls } from "~/agent/jobs/front-calls.ts";
import type { FrontCommands } from "~/agent/jobs/front-commands.ts";
import { frontStopper } from "~/agent/jobs/front-stop.ts";
import type { Live } from "~/agent/live.ts";
import { frontSubagents } from "~/agent/subagents/front.ts";

test("a call that has ended but is not yet recorded as done is settling, not nothing", async () => {
  const slots = ["bash", "agent"].map((name, at) => ({ callId: name, name, status: "running", taskId: at + 1 }));
  const calls = frontCalls();
  for (const { taskId } of slots) calls.start(taskId as TaskId);
  const stop = frontStopper({
    harness: () => ({ snapshot: async () => ({ tools: slots }) }),
    root: () => ({ id: 1, watch: async () => ({ value: { entries: [] }, stop: async () => {} }) }),
    calls,
    commands: { stopCall: () => false } as unknown as FrontCommands,
    agents: frontSubagents(calls),
  } as unknown as Live & Parameters<typeof frontStopper>[0]);

  expect(await stop(context)).toEqual({ commands: 0, subagents: 0, settling: 2 });
});
