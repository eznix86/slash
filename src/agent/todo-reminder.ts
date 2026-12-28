import type { Context } from "@earendil-works/chord/context";
import {
  defineExtension,
  type EntryId,
  type EntryRecord,
  GenerationTask,
  hook,
  type HookApi,
  LiveDoc,
} from "@earendil-works/pi-durable";
import { FROM_THE_PROGRAM } from "~/agent/jobs/notices.ts";
import { todoLines } from "~/agent/todo-note.ts";
import type { Todo } from "~/todos/list.ts";
import type { TodoStore } from "~/todos/store.ts";

const FIRST_REMINDER = 5;
const ENTRIES_AT_ONCE = 200;

export function todoReminder(todos: TodoStore) {
  const reminding = hook(GenerationTask, {
    async beforeRequest({ messages }, api, context) {
      const run = (await api.snapshot(LiveDoc, api.conversationId, context))?.run;
      if (run?.first === undefined) return undefined;
      if (!isDue(silentAnswers(await entriesSince(api, run.first, context)))) return undefined;
      const list = await todos.load().catch(() => undefined);
      const doing = list?.items.filter((item) => item.state === "doing") ?? [];
      if (doing.length === 0) return undefined;
      return { messages: [...messages, { role: "user" as const, content: reminder(doing), timestamp: api.now() }] };
    },
  });
  return defineExtension({ name: "todo-reminder", hooks: [reminding] });
}

async function entriesSince(api: HookApi, first: EntryId, context: Context) {
  const found: EntryRecord[] = [];
  let cursor: Parameters<HookApi["entries"]>[2];
  do {
    const page = await api.entries({ minEntryId: first }, ENTRIES_AT_ONCE, cursor, context);
    found.push(...page.items);
    cursor = page.next;
  } while (cursor !== undefined);
  return found.sort((one, other) => (one.id > other.id ? 1 : -1));
}

function silentAnswers(entries: readonly EntryRecord[]) {
  let count = 0;
  for (const entry of entries) {
    const message = entry.model?.[0];
    if (message?.role !== "assistant" || message.stopReason === "error" || message.stopReason === "aborted") continue;
    const isListed = message.content.some((block) => block.type === "toolCall" && block.name === "todos");
    count = isListed ? 0 : count + 1;
  }
  return count;
}

function isDue(count: number) {
  const waits = count / FIRST_REMINDER + 1;
  return count > 0 && Number.isInteger(waits) && Number.isInteger(Math.log2(waits));
}

function reminder(doing: Todo[]) {
  return [
    FROM_THE_PROGRAM,
    "These todo items are still in doing:",
    ...todoLines(doing),
    "Mark each finished one done now with the todos tool. If none is finished, go on with your work.",
  ].join("\n");
}
