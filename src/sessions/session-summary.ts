import {
  type Commit,
  mainLogOf,
  NEWLINE,
  ROOT_CONVERSATION_ID,
  type Written,
  writtenEntries,
} from "~/support/session-log.ts";
import { endsExchange, isAnswered, textOf } from "~/support/message-text.ts";
import { asTyped, RAN_ENTRY, ranInData } from "~/support/user-command.ts";

const ENTRY = Buffer.from('"kind":"pi.');
const RAN = Buffer.from(`"kind":"${RAN_ENTRY}"`);
const ENTRY_KIND = new RegExp(
  `^(user|assistant|tool-result)","id":\\d+,"conversationId":${ROOT_CONVERSATION_ID}(?![0-9])`,
);

export function summarizeSession(session: string) {
  const file = mainLogOf(session);
  if (!file) return undefined;
  let first: { at: number; title: string } | undefined;
  let messages = 0;
  let lastActivity = 0;

  function sent(at: number, content: unknown) {
    messages++;
    if (!first || at < first.at) first = { at, title: firstLine(content) };
  }

  for (let at = file.indexOf(ENTRY); at >= 0; at = file.indexOf(ENTRY, at + ENTRY.length)) {
    const [, kind] = ENTRY_KIND.exec(file.toString("latin1", at + ENTRY.length, at + ENTRY.length + 80)) ?? [];
    if (!kind) continue;
    lastActivity = Math.max(lastActivity, Number(valueBefore(file, '"timestamp":', at) ?? 0));
    if (kind === "user") sent(at, writtenOn(file, at, "pi.user")?.model?.[0]?.content);
    if (kind === "assistant" && isAnswered(valueBefore(file, '"stopReason":', at))) messages++;
  }
  for (let at = file.indexOf(RAN); at >= 0; at = file.indexOf(RAN, at + RAN.length)) {
    const ran = writtenOn(file, at, RAN_ENTRY);
    if (!ran) continue;
    lastActivity = Math.max(lastActivity, ran.model?.[0]?.timestamp ?? 0);
    sent(at, sentAs(ran));
  }
  return first === undefined ? undefined : { title: first.title, messages, lastActivity };
}

export type Said = { kind: "sent" | "answer"; text: string };

export function lastExchangeOf(session: string) {
  let exchange: Said[] = [];
  let isOver = false;
  for (const value of writtenEntries(session).entries) {
    const message = value.model?.[0];
    if (value.kind === "pi.user" || value.kind === RAN_ENTRY) {
      if (isOver) exchange = [];
      isOver = false;
      exchange.push({ kind: "sent", text: sentAs(value) });
    }
    if (value.kind !== "pi.assistant") continue;
    isOver = endsExchange(message);
    const text = message?.stopReason === "error" ? "" : textOf(message);
    if (text) exchange.push({ kind: "answer", text });
  }
  return exchange;
}

function valueBefore(file: Buffer, key: string, before: number) {
  const at = file.lastIndexOf(key, before);
  if (at < 0) return undefined;
  const [, value] = /^"?([\w.]+)/.exec(file.toString("latin1", at + key.length, at + key.length + 24)) ?? [];
  return value;
}

function writtenOn(file: Buffer, at: number, kind: string) {
  const line = file.toString("utf8", file.lastIndexOf(NEWLINE, at) + 1, file.indexOf(NEWLINE, at));
  const { writes } = JSON.parse(line) as Commit;
  return writes.find(({ value }) => value?.conversationId === ROOT_CONVERSATION_ID && value.kind === kind)?.value;
}

function sentAs({ kind, data, model }: Written) {
  return kind === RAN_ENTRY ? asTyped(ranInData(data).command) : textOf(model?.[0]);
}

function firstLine(content: unknown) {
  return (
    textOf({ content })
      .split("\n")
      .find((line) => line.trim())
      ?.slice(0, 500) ?? ""
  );
}
