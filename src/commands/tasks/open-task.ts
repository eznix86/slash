import { basename } from "node:path";
import type { CompactionOutcome } from "~/agent/compaction-outcome.ts";
import type { Conversation } from "~/agent/conversation.ts";
import { newestSummary, recordedEntries } from "~/agent/recorded-entries.ts";
import type { App } from "~/app.ts";
import { linkedAgent } from "~/commands/host/linked-agent.ts";
import type { Stay } from "~/commands/chat/stay.ts";
import { deliveryLines } from "~/commands/tasks/delivery-lines.ts";
import { enterFolder, showAsProject } from "~/commands/tasks/task-folder.ts";
import { noteOn } from "~/commands/tasks/task-words.ts";
import { COMMAND_NAME } from "~/config/name.ts";
import { saveCurrentSession } from "~/sessions/current-session.ts";
import { describePlace, placeKindOf } from "~/sessions/place.ts";
import { Departed } from "~/support/interrupt.ts";
import { connectMessages, Declined, Refused } from "~/support/socket-messages.ts";
import { joinHost } from "~/tasks/host-link.ts";
import { PROTOCOL_VERSION } from "~/tasks/protocol.ts";
import type { TaskRecord } from "~/tasks/record.ts";
import { openTaskStore, type TaskStore } from "~/tasks/store.ts";

export async function openTask(app: App, record: TaskRecord): Promise<Stay> {
  const { terminal } = app;
  const store = openTaskStore(app.home);
  const joined = await attach(app, store, record);
  const { model, thinking, firstLine, warnings, draft, compacted } = joined.first;
  try {
    enterFolder(record);
    await showAsProject(app.home.directory, record);
    const kind = placeKindOf(record.session, app.home);
    const place = await describePlace(kind, process.cwd(), app.home);
    terminal.intro(firstLine);
    for (const warning of warnings) terminal.warn(warning);
    const delivery = store.read(record.id)?.delivery;
    for (const line of delivery ? deliveryLines(delivery) : []) terminal.intro(line);
    const session = basename(record.session);
    const opened = linkedAgent(app, joined, {
      session: record.session,
      model,
      thinking,
      hasUnfinishedRun: false,
      timedBy: "host",
      close: joined.leave,
    });
    return {
      ...opened,
      conversation: sayingUnseen(opened.conversation, record, compacted),
      present: {
        kind: "hosted",
        place,
        options: { place: kind, session: { kind: "named", id: session } },
        sessionId: session,
        task: record.id,
      },
      arrival: { unfinished: "join" },
      draft,
      schedules: "announced",
      leftFinished: record.fromForeground ? () => saveCurrentSession(place.sessions, session) : undefined,
    };
  } catch (error) {
    await joined.leave();
    throw error;
  }
}

function sayingUnseen(conversation: Conversation, record: TaskRecord, unseen?: CompactionOutcome): Conversation {
  if (unseen?.kind !== "compacted") return conversation;
  const { before, after, cost, reason } = unseen;
  const summary = newestSummary(recordedEntries(record.session).entries);
  return {
    ...conversation,
    compactionSize: async (from, to) =>
      to === summary ? { before, after, cost, isIdle: reason === "idle" } : conversation.compactionSize(from, to),
  };
}

async function attach({ terminal }: App, store: TaskStore, record: TaskRecord) {
  const { id } = record;
  try {
    const connection = await connectMessages(store.socketPath(record.socket), PROTOCOL_VERSION);
    return await joinHost(
      connection,
      { kind: "attach" },
      {
        intro: terminal.intro,
        delivered: terminal.afterAnswer,
        warn: terminal.warn,
        unsent: terminal.unsent,
        notSent: (text) => terminal.notSent([text]),
        lost: () => new Departed(whatBecameOf(store, id)),
      },
    );
  } catch (error) {
    if (error instanceof Refused) {
      throw new Error(
        `Task ${id} runs with another version of ${COMMAND_NAME}. ` +
          `To see it: ${COMMAND_NAME} tasks read ${id}. To stop it: ${COMMAND_NAME} tasks stop ${id}`,
      );
    }
    if (error instanceof Declined || error instanceof Departed) throw error;
    const isAlive = store.isAlive(id);
    const silent = `Task ${id} does not respond. Stop it with ${COMMAND_NAME} tasks stop ${id}.`;
    throw new Error(isAlive ? silent : whatBecameOf(store, id));
  }
}

function whatBecameOf(store: TaskStore, id: number) {
  const end = store.read(id)?.end;
  if (!end) store.markSeen(id);
  if (end && end.kind !== "stopped") return `Task ${id} has ended`;
  return `Task ${id} ${noteOn(end ?? { kind: "interrupted" })}`;
}
