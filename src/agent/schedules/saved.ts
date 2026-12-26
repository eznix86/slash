import type { Context } from "@earendil-works/chord/context";
import { createSession, ROOT_CONVERSATION_ID } from "@earendil-works/pi-durable";
import { openNodeJsonlStorage } from "@earendil-works/pi-durable/storage/jsonl/node";
import { unmarkScheduled } from "~/agent/schedules/mark.ts";
import { removeFrom } from "~/agent/schedules/removal.ts";
import { SchedulesDoc } from "~/agent/schedules/store.ts";

export async function readSaved(session: string, context: Context) {
  const storage = await openNodeJsonlStorage(session, context, { readOnly: true });
  const saved = createSession(storage);
  try {
    return await saved.snapshot(SchedulesDoc, ROOT_CONVERSATION_ID, context);
  } finally {
    await saved.close(context);
  }
}

export async function removeSaved(session: string, id: string, context: Context) {
  const saved = createSession(await openNodeJsonlStorage(session, context));
  try {
    await saved.commit(async (tx) => {
      await removeFrom(tx, ROOT_CONVERSATION_ID, id, Date.now());
    }, context);
    const left = await saved.snapshot(SchedulesDoc, ROOT_CONVERSATION_ID, context);
    if (!left?.schedules.length) unmarkScheduled(session);
  } finally {
    await saved.close(context);
  }
}
