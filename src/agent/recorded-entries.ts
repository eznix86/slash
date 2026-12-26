import { CompactionEntry, type EntryRecord, ToolResultEntry } from "@earendil-works/pi-durable";
import { QUIET_NOTICE, SCHEDULE_NOTE, WAKING_NOTICE } from "~/agent/jobs/notices.ts";
import { isRan } from "~/agent/conversation-calls.ts";
import { isRecord } from "~/support/guards.ts";
import { writtenEntries } from "~/support/session-log.ts";
import { RAN_ENTRY } from "~/support/user-command.ts";

export type RecordedEntry = EntryRecord;

export function recordedEntries(session: string) {
  const { entries: written, unreadable } = writtenEntries(session);
  const values: unknown[] = written;
  const entries = values.filter(isEntry);
  return { entries, skipped: unreadable + values.length - entries.length };
}

export const newestSummary = (entries: readonly RecordedEntry[]) =>
  entries.findLast((entry) => CompactionEntry.is(entry))?.id;

function isEntry(value: unknown): value is RecordedEntry {
  if (!isRecord(value) || !Number.isSafeInteger(value.id) || typeof value.kind !== "string") return false;
  const isModel = value.model === undefined || (Array.isArray(value.model) && value.model.every(isMessage));
  return isModel && hasItsData(value.kind, value.data);
}

function hasItsData(kind: string, data: unknown) {
  switch (kind) {
    case ToolResultEntry.kind:
      return isRecord(data) && isListOf(data.diagnostics, (one) => isRecord(one) && typeof one.message === "string");
    case CompactionEntry.kind:
      return isRecord(data);
    case WAKING_NOTICE:
    case QUIET_NOTICE:
    case SCHEDULE_NOTE:
      return isRecord(data) && isListOf(data.lines, (line) => typeof line === "string");
    case RAN_ENTRY:
      return isRecord(data) && isRan(data.ran);
    default:
      return true;
  }
}

function isMessage(message: unknown) {
  if (!isRecord(message) || typeof message.role !== "string") return false;
  if (message.role === "assistant") return isListOf(message.content, isBlock);
  return message.content === undefined || typeof message.content === "string" || isListOf(message.content, isBlock);
}

function isBlock(block: unknown) {
  if (!isRecord(block)) return false;
  if (block.type === "text") return typeof block.text === "string";
  return block.type !== "toolCall" || (typeof block.name === "string" && isRecord(block.arguments));
}

function isListOf(value: unknown, isOne: (one: unknown) => boolean) {
  return Array.isArray(value) && value.every(isOne);
}
