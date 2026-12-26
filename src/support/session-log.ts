import { readFileSync } from "node:fs";
import { join } from "node:path";
import { hasCode } from "~/support/files.ts";

export const ROOT_CONVERSATION_ID = 1;
export const NEWLINE = "\n".charCodeAt(0);

export type Message = { role?: string; content?: unknown; stopReason?: string; timestamp?: number };

export type Written = { kind?: string; conversationId?: number; data?: unknown; model?: Message[] };

export type Commit = { writes: { type: string; value?: Written }[] };

export function completeLines(path: string) {
  try {
    const file = readFileSync(path);
    return file.subarray(0, file.lastIndexOf(NEWLINE) + 1);
  } catch (error) {
    if (!hasCode(error, "ENOENT")) throw error;
    return undefined;
  }
}

export const mainLogOf = (session: string) => completeLines(join(session, "main.jsonl"));

export function writtenEntries(session: string) {
  const lines = mainLogOf(session)?.toString("utf8").split("\n") ?? [];
  let unreadable = 0;
  const entries = lines.flatMap((line) => {
    if (!line.includes('"type":"entry"')) return [];
    const commit = parsedCommit(line);
    if (!commit) unreadable++;
    return (commit?.writes ?? []).flatMap(({ type, value }) =>
      type === "entry" && value?.conversationId === ROOT_CONVERSATION_ID ? [value] : [],
    );
  });
  return { entries, unreadable };
}

function parsedCommit(line: string) {
  try {
    return JSON.parse(line) as Commit;
  } catch {
    return undefined;
  }
}
