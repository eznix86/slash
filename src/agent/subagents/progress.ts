import type { Context } from "@earendil-works/chord/context";
import type { Cursor } from "@earendil-works/pi-durable";
import { type Conversation, type EntryId, type EntryRecord, LiveDoc, type LiveState } from "@earendil-works/pi-durable";
import { readDoc } from "~/agent/view-docs.ts";
import type { AgentActivity } from "~/console/components/agent-progress.ts";
import { onMachine } from "~/console/components/tool-words.ts";

type Call = { name: string; args: Record<string, unknown> };

export type Steps = { steps: number; activity?: AgentActivity };

function addCalls(calls: Map<string, Call>, entries: readonly EntryRecord[]) {
  for (const entry of entries) {
    const message = entry.model?.[0];
    if (message?.role !== "assistant" || message.stopReason === "error" || message.stopReason === "aborted") continue;
    for (const block of message.content) {
      if (block.type === "toolCall") calls.set(block.id, { name: block.name, args: block.arguments });
    }
  }
}

type Read = { calls: Map<string, Call>; upTo?: EntryId };

async function readCalls(conversation: Conversation, known: Read, context: Context) {
  const query = { order: "ascending" as const, ...(known.upTo === undefined ? {} : { minEntryId: known.upTo }) };
  let cursor: Cursor | undefined;
  do {
    const page = await conversation.entries(query, 500, cursor, context);
    addCalls(known.calls, page.items);
    known.upTo = page.items.at(-1)?.id ?? known.upTo;
    cursor = page.next;
  } while (cursor !== undefined);
  return known.calls;
}

const callsSoFar = (conversation: Conversation, context: Context) =>
  readCalls(conversation, { calls: new Map() }, context);

export async function countSteps(conversation: Conversation, context: Context) {
  return (await callsSoFar(conversation, context)).size;
}

function targetOf({ name, args }: Call) {
  const argument = String(args.command ?? args.path ?? args.pattern ?? args.glob ?? args.query ?? args.url ?? "");
  const { on, target } = onMachine(name, args, argument);
  return on ? `${on.trim()} ${target}` : target;
}

function stepsFrom(calls: Map<string, Call>, tools: LiveState["tools"]): Steps {
  const running = tools?.findLast((slot) => slot.status !== "done");
  const id = running?.callId ?? [...calls.keys()].at(-1);
  const call = id === undefined ? undefined : calls.get(id);
  const activity = call && { tool: call.name, target: targetOf(call).slice(0, 200), isDone: !running };
  return { steps: calls.size, ...(activity ? { activity } : {}) };
}

export function createStepReader() {
  const read = new Map<Conversation["id"], Read>();
  return async (conversation: Conversation, tools: LiveState["tools"], context: Context) => {
    const known = read.get(conversation.id) ?? { calls: new Map() };
    read.set(conversation.id, known);
    return stepsFrom(await readCalls(conversation, known, context), tools);
  };
}

export type StepReader = ReturnType<typeof createStepReader>;

export async function followSteps(conversation: Conversation, show: (now: Steps) => Promise<void>, context: Context) {
  const calls = await callsSoFar(conversation, context);
  const watch = await conversation.watch(context);
  let shown = "";

  async function report(view: typeof watch.value) {
    addCalls(calls, view.entries);
    const now = stepsFrom(calls, readDoc(view, LiveDoc)?.tools);
    const text = JSON.stringify(now);
    if (text === shown) return;
    shown = text;
    await show(now);
  }

  await report(watch.value);
  watch.start(async (call) => {
    if (call.kind === "value") await report(call.value);
  });
  return { stop: async () => void (await watch.stop()) };
}
