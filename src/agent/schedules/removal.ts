import { type ConversationId, InboxDoc, type Tx } from "@earendil-works/pi-durable";
import { dropRun } from "~/agent/schedules/due.ts";
import { schedulesOf } from "~/agent/schedules/store.ts";

export async function removeFrom(tx: Tx, conversation: ConversationId, id: string, now: number) {
  const doc = await schedulesOf(tx, conversation);
  const found = doc.schedules.find((schedule) => schedule.id === id);
  if (!found) return undefined;
  const { title } = found;
  const waiting = doc.runs.find((run) => run.schedule === id)?.submission;
  const sent = waiting === undefined ? undefined : await tx.submission(waiting);
  doc.schedules = doc.schedules.filter((schedule) => schedule.id !== id);
  if (sent?.status === "queued") {
    const inbox = await tx.doc(InboxDoc, conversation);
    inbox.items = inbox.items.filter((item) => item.id !== sent.id);
    tx.settleSubmission(sent.id, { status: "unanswered", reason: "aborted" });
    dropRun(doc, sent.id, now);
  }
  return title;
}
