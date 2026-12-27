import { applyImmutable } from "@earendil-works/chord/delta";
import type { ConversationView, EntryId, EntryRecord } from "@earendil-works/pi-durable";
import type { Conversation } from "~/agent/conversation.ts";
import { watchedEntries } from "~/agent/current-entries.ts";
import type { Beside } from "~/agent/shell/beside.ts";
import { narrate, type Surface } from "~/agent/transcript/narrate.ts";
import type { Terminal } from "~/console/terminal.ts";

export type Replay =
  | { kind: "since"; entry: EntryId }
  | { kind: "unprinted"; printed?: EntryId; recorded: readonly EntryRecord[] }
  | { kind: "all" };

export type Following = {
  conversation: Conversation;
  terminal: Terminal;
  ownPrompt?: string;
  replay?: Replay;
  beside?: Beside;
  shownThrough?: (entry: EntryId) => void;
};

export async function newestEntry(conversation: Conversation) {
  return (await watchedEntries(conversation.watch())).at(-1)?.id;
}

type Shown = Omit<Following, "terminal" | "conversation"> & {
  conversation: Pick<Conversation, "watch" | "compactionSize">;
  terminal: Surface;
};

export async function followTranscript<T>(following: Shown, work: () => Promise<T>) {
  const { conversation, terminal, ownPrompt, replay, shownThrough } = following;
  const watch = await conversation.watch();
  terminal.startRun(watch.clock.startedAt);
  let view = watch.value;
  const start = replay?.kind === "unprinted" ? withRecorded(view, replay.recorded) : view;
  const replaysFrom = replay && firstReplayed(start, replay);
  const tokensBefore = watch.clock.tokensBefore;
  const narration = narrate(start, terminal, {
    ownPrompt,
    tokensBefore,
    contextWindow: watch.contextWindow,
    replaysFrom,
    sizeOf: (from, to) => conversation.compactionSize(from, to),
    showsAskedCompaction: replay?.kind === "unprinted",
  });
  let shown = Promise.resolve();
  const show = (next: ConversationView) => (shown = shown.then(() => narration.show(next)));
  if (replay) shown = narration.replay(start);
  watch.start(async (ops) => {
    view = applyImmutable(view, ops);
    await show(view);
  });
  if (replay?.kind !== "unprinted") terminal.working({ word: "Thinking" });
  try {
    await shown;
    return await work();
  } finally {
    await watch.stop();
    const latest = await conversation.watch();
    await show(latest.value);
    await latest.stop();
    const newest = latest.value.entries.at(-1);
    if (newest) shownThrough?.(newest.id);
    narration.end();
  }
}

function withRecorded(view: ConversationView, recorded: readonly EntryRecord[]) {
  const oldest = view.entries[0]?.id;
  const earlier = recorded.filter((entry) => oldest === undefined || entry.id < oldest);
  return { ...view, entries: [...earlier, ...view.entries] };
}

function firstReplayed({ entries }: ConversationView, replay: Replay) {
  if (replay.kind === "all") return 0;
  const shown = replay.kind === "since" ? replay.entry : replay.printed;
  if (shown === undefined) return 0;
  const after = entries.findIndex((entry) => entry.id > shown);
  return after < 0 ? entries.length : after;
}
