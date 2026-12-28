import type { EntryId } from "~/agent/conversation.ts";
import type { ConversationStatus } from "~/agent/jobs/status.ts";
import { countSchedules } from "~/agent/schedules/status.ts";
import { reportOfRan } from "~/agent/shell/ran.ts";
import { answerInTerminal } from "~/commands/run/answer-in-terminal.ts";
import { withCard } from "~/commands/run/with-card.ts";
import { claimAgent } from "~/commands/run/claim.ts";
import { timerOf } from "~/commands/run/opened.ts";
import { createWork } from "~/commands/work/work.ts";
import { finishSummary } from "~/commands/compaction/compact.ts";
import type { Action } from "~/commands/command-line/action.ts";
import type { App } from "~/app.ts";
import { runInForeground } from "~/commands/run/foreground-command.ts";
import { sayUndoCoverage } from "~/commands/undo.ts";
import { COMMAND_NAME } from "~/config/name.ts";
import { blockedLine } from "~/console/blocked-line.ts";
import type { PlaceKind } from "~/sessions/place.ts";
import { Interrupted } from "~/support/interrupt.ts";

export async function promptCommand(app: App, action: Extract<Action, { kind: "prompt" | "shell" }>) {
  const { terminal } = app;
  const { place, session } = action;
  await using claim = await claimAgent(app, place, session, {
    measures: "process",
    offersWaysOut: true,
    asksJudge: true,
  });
  const opened = await claim.open(action, { announce: true });
  await using agent = opened.conversation;
  const ran = action.kind === "shell" ? await runInForeground(terminal, action.command) : undefined;
  if (ran) terminal.showRan(ran, "line");
  if (action.kind === "shell" && action.quotedLine && ran?.end.kind === "exited" && ran.end.code !== 0) {
    terminal.note(`Patterns need quotes: ${COMMAND_NAME} ! ${action.quotedLine}`);
  }
  if (ran?.end.kind === "stopped") {
    await agent.submit({ text: reportOfRan(ran), delivery: "record", ran });
    terminal.rest();
    throw new Interrupted();
  }
  using _cursor = terminal.hideCursor();
  using work = createWork(app, { conversation: agent, place: claim.place, keepsOnLeaving: true });
  using _bar = work.show();
  if (action.kind === "prompt") terminal.heard(action.prompt);
  let shown: EntryId | undefined;
  const undo = `${COMMAND_NAME} undo`;
  const blocked = `${COMMAND_NAME} blocked`;
  let figures = await withCard(opened, terminal, { undo, blocked }, () =>
    answerInTerminal(opened, terminal, {
      unfinished: agent.hasUnfinishedRun ? "resume" : undefined,
      prompt: action.kind === "shell" ? reportOfRan(ran!) : action.prompt,
      ran,
      typeAhead: "discarded",
      waitsForJobs: true,
      clock: app.clock,
      alert: app.alert,
      shownThrough: (entry) => (shown = entry),
    }),
  );
  if (await finishSummary(terminal, agent, shown)) figures = { ...(await agent.figures()), changed: figures.changed };
  terminal.measurements({ ...figures, model: opened.model.modelId }, { timedBy: timerOf(opened) }, undo);
  await sayUndoCoverage(terminal, claim.place);
  const { blocked: count, notRun } = figures;
  if (count) terminal.showNotice([blockedLine({ blocked: count, notRun }, blocked)]);
  noteWaitingSchedules(app, await agent.status(), place);
  await terminal.viewsClosed();
}

function noteWaitingSchedules({ terminal }: App, { schedules }: ConversationStatus, place: PlaceKind) {
  const count = schedules.isTicking ? 0 : schedules.active.length;
  if (count === 0) return;
  const chat = place === "global" ? `${COMMAND_NAME} g -i` : `${COMMAND_NAME} -i`;
  const [waits, them] = count === 1 ? ["waits", "it"] : ["wait", "them"];
  terminal.note(`${countSchedules(count)} ${waits} · ${chat} starts ${them}`);
}
