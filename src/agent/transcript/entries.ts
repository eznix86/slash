import { type EntryRecord, ToolResultEntry } from "@earendil-works/pi-durable";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import { exchangeStart } from "~/agent/exchange-start.ts";
import type { Inspecting } from "~/agent/questions/inspection-words.ts";
import { AGENT_TOOL, type AgentProgress } from "~/console/components/agent-progress.ts";
import type { ToolOutcome } from "~/console/components/tool-group.ts";
import { isRecord } from "~/support/guards.ts";
import { textOf } from "~/support/message-text.ts";
import type { ShownTodo } from "~/todos/list.ts";

const KEPT_LINES = 400;
const KEPT_LINE_LENGTH = 1000;

const PROGRESS_KINDS = { waiting: true, background: true, running: true, ended: true } satisfies Record<
  AgentProgress["kind"],
  true
>;

export function unprintedFrom(entries: readonly EntryRecord[], unfinished: "resume" | "join" | "woken" | undefined) {
  switch (unfinished) {
    case "join":
      return exchangeStart(entries);
    case "resume": {
      const answered = new Set(entries.map(answeredCall));
      const pending = entries.findIndex((entry) => toolCallsOf(entry).some((call) => !answered.has(call.id)));
      return pending < 0 ? entries.length : pending;
    }
    case "woken":
    case undefined:
      return entries.length;
    default:
      return unfinished satisfies never;
  }
}

function answeredCall(entry: EntryRecord) {
  const message = entry.model?.[0];
  return message?.role === "toolResult" ? message.toolCallId : undefined;
}

export function detailsOf(details: unknown) {
  const { title, items, diff, judged, tried, inspected, inspecting } = isRecord(details) ? details : {};
  return {
    title: typeof title === "string" ? title : undefined,
    todos: Array.isArray(items) ? (items as ShownTodo[]) : undefined,
    changes: typeof diff === "string" ? changedLines(diff) : undefined,
    progress: isProgress(details) ? details : undefined,
    judged: typeof judged === "string" ? judged : undefined,
    inspected: typeof inspected === "string" ? inspected : undefined,
    inspecting: isRecord(inspecting) ? (inspecting as Inspecting) : undefined,
    tried: Array.isArray(tried) ? tried.filter((one) => typeof one === "string") : undefined,
  };
}

function isProgress(details: unknown): details is AgentProgress {
  return isRecord(details) && typeof details.kind === "string" && Object.hasOwn(PROGRESS_KINDS, details.kind);
}

function changedLines(diff: string) {
  const lines = diff.split("\n");
  const count = (sign: string) => lines.filter((line) => line.startsWith(sign)).length;
  return {
    added: count("+"),
    removed: count("-"),
    lines: lines.slice(0, KEPT_LINES).map((line) => line.slice(0, KEPT_LINE_LENGTH)),
    dropped: Math.max(0, lines.length - KEPT_LINES),
  };
}

export function thinkingOf(message: { content?: unknown } | undefined) {
  const content = (message?.content ?? []) as AssistantMessage["content"];
  return content
    .flatMap((block) => (block.type === "thinking" && !block.redacted && block.thinking ? [block.thinking] : []))
    .join("\n\n");
}

export function outputOf(entry: EntryRecord) {
  const message = entry.model?.[0];
  if (message?.role !== "toolResult") return undefined;
  const diagnostics = ToolResultEntry.is(entry) ? entry.data.diagnostics : [];
  const last = message.content.at(-1);
  const isReport = diagnostics.length > 0 && last?.type === "text" && last.text.startsWith("<harness>");
  const content = isReport ? message.content.slice(0, -1) : message.content;
  const dropped = diagnostics.find((diagnostic) => diagnostic.code === "truncated")?.message.match(/(\d+) lines/)?.[1];
  return { text: textOf({ content }), droppedLines: Number(dropped ?? 0) };
}

export function toolCallsOf(entry: EntryRecord) {
  const message = entry.model?.[0];
  if (message?.role !== "assistant") return [];
  if (message.stopReason === "error" || message.stopReason === "aborted") return [];
  return message.content.filter((block) => block.type === "toolCall");
}

export function outcomeOf(entry: EntryRecord): ToolOutcome {
  const message = entry.model?.[0];
  if (message?.role !== "toolResult") return { state: "done" };
  if (!message.isError) {
    const { changes, todos } = detailsOf(message.details);
    return { state: "done", changes, todos: message.toolName === "todos" ? todos : undefined };
  }
  if (isRecord(message.details) && message.details.stopped === true) return { state: "stopped" };
  const diagnostics = ToolResultEntry.is(entry) ? entry.data.diagnostics : [];
  if (diagnostics.some((diagnostic) => diagnostic.code === "aborted")) return { state: "stopped" };
  const exit = diagnostics.find((diagnostic) => diagnostic.code === "exit_code")?.message.match(/\d+$/)?.[0];
  const agentReason = message.toolName === AGENT_TOOL ? reasonOf(detailsOf(message.details).progress) : undefined;
  return {
    state: "failed",
    reason: agentReason ?? whyItFailed(entry),
    exitCode: exit === undefined ? undefined : Number(exit),
  };
}

function reasonOf(progress: AgentProgress | undefined) {
  return progress?.kind === "ended" ? progress.reason : undefined;
}

function whyItFailed(entry: EntryRecord) {
  const diagnosed = ToolResultEntry.is(entry) ? entry.data.diagnostics.map((diagnostic) => diagnostic.message) : [];
  return diagnosed.join(". ") || (textOf(entry.model?.[0]).trim().split("\n").at(-1) ?? "");
}
