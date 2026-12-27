import type { EntryId, EntryRecord, SettledSubmissionRecord } from "@earendil-works/pi-durable";
import { textOf } from "~/support/message-text.ts";

export const REPORT_TOKENS = 2000;
export const REPORT_CHARACTERS = REPORT_TOKENS * 4;

const CUT_MARK = `[Report cut here: it was longer than ${REPORT_TOKENS} tokens]`;

function limitReport(report: string) {
  if (report.length <= REPORT_CHARACTERS) return report;
  return `${report.slice(0, REPORT_CHARACTERS).toWellFormed()}\n${CUT_MARK}`;
}

type Reported = { kind: "report"; text: string } | { kind: "failed"; reason: string };

export async function reportFrom(
  settled: SettledSubmissionRecord,
  entryAt: (answer: EntryId) => Promise<EntryRecord | undefined>,
): Promise<Reported> {
  if (settled.status === "unanswered") {
    const detail = typeof settled.detail === "string" ? `: ${settled.detail}` : "";
    return { kind: "failed", reason: `${settled.reason}${detail}` };
  }
  const entry = settled.type === "input" ? await entryAt(settled.answer) : undefined;
  const text = textOf(entry?.model?.[0]).trim();
  if (!text) return { kind: "failed", reason: "it ended without a report" };
  return { kind: "report", text: limitReport(text) };
}
