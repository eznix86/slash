import { join } from "node:path";
import type { Conversation, EntryId } from "~/agent/conversation.ts";
import { recordedSize } from "~/agent/context-size.ts";
import { type RecordedEntry, recordedEntries } from "~/agent/recorded-entries.ts";
import { isFromTheUser } from "~/agent/shell/ran.ts";
import { unprintedFrom } from "~/agent/transcript/entries.ts";
import { type Replay } from "~/agent/transcript/follow.ts";
import { type Narration, replayRecorded, type Surface } from "~/agent/transcript/narrate.ts";
import type { App } from "~/app.ts";
import { noSessions } from "~/commands/sessions/session-list.ts";
import type { Stay } from "~/commands/chat/stay.ts";
import { sayUnread } from "~/commands/sessions/unread-line.ts";
import { createPlainPage } from "~/console/plain-page.ts";
import { clean } from "~/console/rendering/clean.ts";
import { oneLine } from "~/console/rendering/one-line.ts";
import { joinRows } from "~/console/rendering/rows.ts";
import type { Terminal } from "~/console/terminal.ts";
import { KEPT_ROWS } from "~/console/work/paged-screen.ts";
import { currentSessionNow } from "~/sessions/current-session.ts";
import { describePlace, type PlaceKind } from "~/sessions/place.ts";
import { sessionIds } from "~/sessions/session-ids.ts";
import { counted } from "~/support/counted.ts";
import { describeFailure } from "~/support/interrupt.ts";
import { isAnswered } from "~/support/message-text.ts";

type Sizing = Pick<Narration, "sizeOf">;

export async function historyCommand(app: App, { place: kind }: { place: PlaceKind }) {
  const place = await describePlace(kind, process.cwd(), app.home);
  const id = currentSessionNow(place.sessions, sessionIds(place.sessions));
  if (id === undefined) return app.terminal.note(noSessions(place));
  const { entries, skipped } = recordedEntries(join(place.sessions, id));
  const sizing: Sizing = { sizeOf: async (_from, to) => recordedSize(entries, to) };
  if (app.terminal.streamsAnswers) {
    const { rows } = await drawn(app.terminal, entries, sizing);
    if (rows.length > 0) process.stdout.write(`${joinRows(rows)}\n`);
  } else {
    const page = createPlainPage();
    await narrateAll(entries, page.surface, sizing);
    process.stdout.write(page.text());
  }
  sayUnread(app.terminal, skipped);
}

export async function showHistory(terminal: Terminal, { present, conversation }: Stay) {
  await guarded(terminal, async () => {
    const { entries, skipped } = entriesAt(present);
    const { rows } = await drawn(terminal, entries, sizeIn(conversation));
    if (rows.length > 0) terminal.printPast(joinRows(rows));
    sayUnread(terminal, skipped);
  });
}

export type Printed = { seen?: EntryId; replay?: Replay };

const BEFORE_ALL = 0 as EntryId;

export async function showArrival(terminal: Terminal, { present, conversation, arrival }: Stay): Promise<Printed> {
  const shown = await guarded(terminal, async (): Promise<Printed> => {
    const { entries: recorded, skipped } = entriesAt(present);
    const printed = recorded.slice(0, unprintedFrom(recorded, arrival.unfinished));
    const latest = latestPart(await drawn(terminal, printed, sizeIn(conversation)), terminal.dim);
    if (latest.length > 0) terminal.printPast(latest);
    sayUnread(terminal, skipped);
    const seen = printed.at(-1)?.id;
    const replay = arrival.unfinished && { kind: "unprinted" as const, printed: seen, recorded };
    return { seen: seen ?? BEFORE_ALL, replay };
  });
  return shown ?? { replay: arrival.unfinished && { kind: "unprinted", recorded: [] } };
}

export async function recordArrival(terminal: Terminal, stay: Stay, { isPrinted }: { isPrinted: boolean }) {
  const { present, conversation, arrival, seen } = stay;
  if (!terminal.belongsTo(join(present.place.sessions, present.sessionId))) return;
  await guarded(terminal, async () => {
    const { entries } = entriesAt(present);
    const earlier = isPrinted
      ? entries.slice(0, unprintedFrom(entries, arrival.unfinished))
      : entries.filter((entry) => seen !== undefined && entry.id <= seen);
    await narrateAll(earlier, terminal.recorded(), sizeIn(conversation));
  });
}

async function guarded<T>(terminal: Terminal, show: () => Promise<T>) {
  try {
    return await show();
  } catch (error) {
    terminal.warn(oneLine(clean(`The conversation could not be printed: ${describeFailure(error)}`)));
    return undefined;
  }
}

const entriesAt = ({ place, sessionId }: Stay["present"]) => recordedEntries(join(place.sessions, sessionId));

const sizeIn = (conversation: Conversation): Sizing => ({
  sizeOf: (from, to) => conversation.compactionSize(from, to),
});

async function narrateAll(entries: RecordedEntry[], surface: Surface, options: Narration = {}) {
  const whole = { ...options, replaysFrom: 0, showsAskedCompaction: true };
  (await replayRecorded(entries, surface, whole)).end();
}

async function drawn(terminal: Terminal, entries: RecordedEntry[], { sizeOf }: Sizing = {}) {
  const page = terminal.wholePage();
  const starts: { entry: RecordedEntry; row: number }[] = [];
  function yourMessage(entry: RecordedEntry) {
    page.surface.rest();
    starts.push({ entry, row: page.wrappedRows().length });
  }
  await narrateAll(entries, page.surface, { sizeOf, yourMessage });
  return { rows: page.wrappedRows(), starts, entries };
}

function latestPart({ rows, starts, entries }: Awaited<ReturnType<typeof drawn>>, dim: Terminal["dim"]) {
  const earliest = rows.length - KEPT_ROWS;
  if (earliest <= 0) return joinRows(rows);
  const next = starts.find(({ row }) => row >= earliest);
  let from = next?.row ?? earliest;
  while (rows[from]?.text === "") from++;
  const holding = starts.findLast(({ row }) => row < earliest);
  const hidden = next ? entries.indexOf(next.entry) : holding ? entries.indexOf(holding.entry) + 1 : 0;
  const earlier = messagesIn(entries.slice(0, hidden));
  const above = earlier === 0 ? "Earlier lines" : `Earlier: ${counted(earlier, "message")}`;
  return `${dim(`  ${above} · /history`)}\n\n${joinRows(rows.slice(from))}`;
}

function messagesIn(entries: RecordedEntry[]) {
  return entries.filter((entry) => {
    const message = entry.model?.[0];
    return isFromTheUser(entry) || (message?.role === "assistant" && isAnswered(message.stopReason));
  }).length;
}
