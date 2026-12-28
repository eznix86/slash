import type { ConversationView, EntryId, EntryRecord } from "@earendil-works/pi-durable";
import { CompactionEntry, type CompactionReason, InboxDoc, LiveDoc, UserEntry } from "@earendil-works/pi-durable";
import { createStatusReader, tokensOf } from "~/agent/activity-status.ts";
import type { CompactionSize } from "~/agent/context-size.ts";
import type { Tokens } from "~/agent/conversation.ts";
import { noticeLines } from "~/agent/jobs/notices.ts";
import { ranIn } from "~/agent/shell/ran.ts";
import { detailsOf, outcomeOf, outputOf, thinkingOf, toolCallsOf } from "~/agent/transcript/entries.ts";
import { queuedInputs, readDoc } from "~/agent/view-docs.ts";
import { AGENT_TOOL } from "~/console/components/agent-progress.ts";
import { formatCompaction } from "~/console/measurements.ts";
import type { Terminal } from "~/console/terminal.ts";
import {
  MACHINE_TOOLS,
  ASK_TOOL,
  BACKGROUND_TOOL,
  NAME_SESSION_TOOL,
  SCHEDULE_TOOL,
  TASK_TOOL,
  TERMINAL_TOOL,
  WEB_SEARCH_TOOL,
} from "~/console/components/tool-words.ts";
import { textOf } from "~/support/message-text.ts";

const NAMED_BY_RESULT = [
  WEB_SEARCH_TOOL,
  BACKGROUND_TOOL,
  SCHEDULE_TOOL,
  TASK_TOOL,
  TERMINAL_TOOL,
  ASK_TOOL,
  NAME_SESSION_TOOL,
  ...MACHINE_TOOLS,
];

export type Surface = Pick<
  Terminal,
  | "streamsAnswers"
  | "startRun"
  | "intro"
  | "warn"
  | "showSent"
  | "showNotice"
  | "showQueued"
  | "replayRan"
  | "tool"
  | "toolProgress"
  | "toolSearch"
  | "toolOutput"
  | "working"
  | "idle"
  | "showAllText"
  | "thinking"
  | "answer"
  | "endThought"
  | "textHasFlowedOut"
  | "endMessage"
  | "rest"
>;

export type Narration = {
  ownPrompt?: string;
  tokensBefore?: Tokens;
  contextWindow?: number;
  replaysFrom?: number;
  sizeOf?: (from: EntryId, to: EntryId) => Promise<CompactionSize>;
  showsAskedCompaction?: boolean;
  yourMessage?: (entry: EntryRecord) => void;
};

export async function replayRecorded(entries: readonly EntryRecord[], terminal: Surface, options: Narration) {
  const view = { entries, docs: {} } as unknown as ConversationView;
  const narration = narrate(view, terminal, options);
  await narration.replay(view);
  return narration;
}

export function narrate(start: ConversationView, terminal: Surface, options: Narration = {}) {
  const { ownPrompt, tokensBefore = tokensOf(start), contextWindow, replaysFrom, sizeOf } = options;
  const { showsAskedCompaction, yourMessage } = options;
  let unprinted = ownPrompt;
  let isCatchingUp = false;
  const seen = new Set(start.entries.slice(0, replaysFrom).map((entry) => entry.id));
  const skipped = terminal.streamsAnswers && replaysFrom === undefined;
  let streamed = skipped ? textOf(readDoc(start, LiveDoc)?.generation?.message).length : 0;
  let thought = skipped ? thinkingOf(readDoc(start, LiveDoc)?.generation?.message).length : 0;
  let announcedRetry: number | undefined;
  const readStatus = createStatusReader(tokensBefore, contextWindow);
  let newest = start.entries.slice(0, replaysFrom).at(-1)?.id;

  async function compacted(entry: EntryRecord, before: EntryId | undefined) {
    const { reason } = entry.data as { reason: CompactionReason };
    if (reason === "manual" && !(showsAskedCompaction && isCatchingUp)) return;
    const size = before === undefined ? {} : await sizeOf?.(before, entry.id).catch(() => undefined);
    terminal.showNotice([formatCompaction(size ?? {})]);
  }
  const calls = new Map<string, Record<string, unknown>>();
  for (const call of start.entries.flatMap(toolCallsOf)) calls.set(call.id, call.arguments);

  function think(thinking: string) {
    const end = endsInHalfACharacter(thinking) ? thinking.length - 1 : thinking.length;
    if (end <= thought) return;
    if (streamed > 0) terminal.endThought();
    terminal.thinking(thinking.slice(thought, end));
    thought = end;
  }

  function stream(text: string) {
    const end = endsInHalfACharacter(text) ? text.length - 1 : text.length;
    if (end <= streamed) return;
    terminal.answer(text.slice(streamed, end));
    streamed = end;
  }

  async function commit(entry: EntryRecord) {
    const message = entry.model?.[0];
    const before = newest;
    newest = entry.id;
    if (CompactionEntry.is(entry)) return compacted(entry, before);
    const notice = noticeLines(entry);
    if (notice) return terminal.showNotice(notice);
    const ran = ranIn(entry);
    if (ran) {
      yourMessage?.(entry);
      return terminal.replayRan(ran);
    }
    if (UserEntry.is(entry) && message?.role === "user") {
      const text = textOf(message);
      if (text !== unprinted) {
        yourMessage?.(entry);
        return terminal.showSent(text);
      }
      unprinted = undefined;
    }
    if (message?.role === "toolResult") {
      const args = calls.get(message.toolCallId) ?? {};
      const hasOutput = ["bash", AGENT_TOOL, TERMINAL_TOOL].includes(message.toolName);
      const output = hasOutput ? outputOf(entry) : undefined;
      const details = detailsOf(message.details);
      const progress = message.toolName === AGENT_TOOL ? details.progress : undefined;
      const subject = NAMED_BY_RESULT.includes(message.toolName) ? details.title : undefined;
      const { judged, tried, inspected } = details;
      const found = { output, progress, subject, judged, tried, inspected };
      const call = { id: message.toolCallId, name: message.toolName, args, ...found };
      terminal.tool({ ...call, ...outcomeOf(entry) });
    }
    if (message?.role !== "assistant") return;
    const failed = message.stopReason === "error" || message.stopReason === "aborted";
    if (!failed || (isCatchingUp && message.stopReason === "aborted")) {
      think(thinkingOf(message));
      stream(textOf(message));
      if (isCatchingUp) terminal.showAllText();
      else await terminal.textHasFlowedOut();
    }
    streamed = 0;
    thought = 0;
    terminal.endMessage();
    if (failed) return;
    for (const call of toolCallsOf(entry)) {
      calls.set(call.id, call.arguments);
      terminal.tool({ id: call.id, name: call.name, args: call.arguments, state: "running" });
    }
  }

  const narration = {
    async replay(view: ConversationView) {
      isCatchingUp = true;
      await narration.show(view);
      terminal.showAllText();
      isCatchingUp = false;
    },
    async show(view: ConversationView) {
      for (const entry of view.entries) {
        if (seen.has(entry.id)) continue;
        seen.add(entry.id);
        await commit(entry);
      }
      const { run, generation, tools = [] } = readDoc(view, LiveDoc) ?? {};
      for (const { callId, name, status, output, details, droppedLines = 0 } of tools) {
        const progress = name === AGENT_TOOL && status !== "done" ? detailsOf(details).progress : undefined;
        if (progress) terminal.toolProgress(callId, progress);
        if (name === WEB_SEARCH_TOOL && status !== "done") {
          const { title, tried } = detailsOf(details);
          if (title) terminal.toolSearch(callId, { subject: title, tried });
        }
        if (name === "bash" && status !== "done" && output) {
          terminal.toolOutput(callId, { text: output, droppedLines });
        }
      }
      if (generation?.message) think(thinkingOf(generation.message));
      if (generation?.message && terminal.streamsAnswers) stream(textOf(generation.message));
      if (generation?.retry && generation.retry.at !== announcedRetry) {
        announcedRetry = generation.retry.at;
        terminal.warn(`Retrying after: ${generation.retry.error}`);
      }
      const inFront = tools.filter(({ callId, status }) => status !== "done" && calls.get(callId)?.background !== true);
      const isMovable = inFront.some(({ name, status }) => name === "bash" && status === "running");
      terminal.showQueued(
        queuedInputs(readDoc(view, InboxDoc)).map(({ text, mode }) => ({
          text,
          sendsNow: isMovable && mode === "steer",
        })),
      );
      const isStoppable = inFront.some(({ name }) => name === "bash" || name === AGENT_TOOL);
      if (run) terminal.working({ ...readStatus(view), ...(isStoppable && { isStoppable }) });
      else terminal.idle();
    },
    end() {
      terminal.endMessage();
      terminal.rest();
    },
  };
  return narration;
}

function endsInHalfACharacter(text: string) {
  const last = text.charCodeAt(text.length - 1);
  return last >= 0xd800 && last <= 0xdbff;
}
