import { basename, dirname } from "node:path";
import { eachChange } from "~/agent/changes.ts";
import type { ScheduleRun } from "~/agent/schedules/schedules.ts";
import { ticking } from "~/agent/schedules/status.ts";
import type { CompactionOutcome } from "~/agent/compaction-outcome.ts";
import type { Conversation } from "~/agent/conversation.ts";
import { serveWatches } from "~/agent/serve-conversation.ts";
import { type AppOptions, openApp } from "~/app.ts";
import { claimPlace, type PlaceClaim } from "~/commands/run/place-claim.ts";
import { prepareAgent } from "~/commands/run/prepare-agent.ts";
import { askingTaskAlert, endedTaskAlert, waitingTaskAlert } from "~/commands/host/alerts.ts";
import { idleCompaction } from "~/commands/compaction/idle-compaction.ts";
import type { HostEnding } from "~/commands/host/host-life.ts";
import type { HostScreen } from "~/commands/host/host-screen.ts";
import { type HostedConversation, hostedConversation } from "~/commands/host/hosted-conversation.ts";
import type { ModelChoice } from "~/config/settings.ts";
import { markStartedByAgent, markStartedInBackground } from "~/sessions/background-sessions.ts";
import { saveHostAddress } from "~/sessions/host-address.ts";
import { currentSessionNow, NO_SESSION, saveCurrentSession } from "~/sessions/current-session.ts";
import { sessionIds } from "~/sessions/session-ids.ts";
import { within } from "~/support/socket-messages.ts";
import type { Answers, BecomeTask, Open, Start } from "~/tasks/protocol.ts";
import { titleOfPrompt } from "~/tasks/record.ts";
import { type OwnedTask, openTaskStore } from "~/tasks/store.ts";

const CLEAN_UP_WAIT_MS = 5000;

type Resident = {
  agent: Conversation;
  runs: HostedConversation;
  watches: ReturnType<typeof serveWatches>;
  model: ModelChoice;
};

export type HostRunOptions = { options: AppOptions; screen: HostScreen; socket: string; onIdle: () => void };

export function createHostRun({ options, screen, socket, onIdle }: HostRunOptions) {
  let firstLine = "";
  const intro = (text: string) => {
    firstLine = text;
    screen.tell({ kind: "intro", text });
  };
  const app = openApp({ ...options, terminal: { ...options.terminal, intro, warn: screen.warn } });
  const store = openTaskStore(app.home);
  let claimed: { claim: PlaceClaim; start: Start } | undefined;
  let resident: Resident | undefined;
  let task: OwnedTask | undefined;
  let draft = "";
  let isWatched = false;
  let hasSaidWaiting = false;
  let asked: number[] = [];
  const saidAsking = new Set<number>();
  let waiting: AbortController | undefined;
  let unseen: CompactionOutcome | undefined;

  function compactWhileWaiting() {
    waiting?.abort();
    if (!resident || !task || screen.isWatched()) return;
    waiting = new AbortController();
    const compaction = idleCompaction({
      conversation: keepingUnseen(resident.agent),
      clock: app.clock,
      draft: () => "",
    });
    void compaction(waiting.signal).catch(() => {});
  }

  function keepingUnseen({ idleDue, compact }: Conversation): Pick<Conversation, "idleDue" | "compact"> {
    return {
      idleDue,
      async compact(request) {
        const outcome = await compact(request);
        if (outcome.kind === "compacted" && !screen.isWatched()) unseen = outcome;
        return outcome;
      },
    };
  }

  function sayAsking() {
    if (!task || screen.isTaken()) return;
    const unsaid = asked.filter((question) => !saidAsking.has(question));
    for (const question of unsaid) saidAsking.add(question);
    if (unsaid.length > 0) void app.alert(askingTaskAlert(task.id, titleOf(task.id)));
  }

  const followAsked = (agent: Conversation) =>
    eachChange(
      (...after) => agent.questions(...after),
      (questions) => {
        asked = questions.map((question) => question.id);
        sayAsking();
      },
    );

  const titleOf = (id: number) => store.read(id)?.title ?? "";

  function sayWaiting({ isBusy, isScheduled }: HostedConversation) {
    if (!task || hasSaidWaiting || isBusy() || !isScheduled()) return;
    hasSaidWaiting = true;
    if (!isWatched) void app.alert(waitingTaskAlert(task.id, titleOf(task.id)));
  }

  function present<T>(value: T | undefined) {
    if (value === undefined) throw new Error("This task has not started yet");
    return value;
  }

  async function closeAgent() {
    waiting?.abort();
    const closing = resident;
    resident = undefined;
    asked = [];
    if (!closing) return;
    await closing.watches.stopAll().catch(() => {});
    await closing.agent[Symbol.asyncDispose]();
  }

  async function becomeTask({ runs }: Resident, { title, startedBy }: Pick<BecomeTask, "title" | "startedBy">) {
    const { claim, start } = present(claimed);
    const { sessions, cwd } = claim.place;
    const session = claim.session.path;
    const prompt = runs.prompt() ?? (await runs.conversation.lastExchange())?.sent ?? "";
    markStartedInBackground(session);
    if (currentSessionNow(dirname(session), sessionIds(sessions)) === basename(session)) {
      saveCurrentSession(sessions, NO_SESSION);
    }
    return store.create({
      session,
      folder: cwd,
      title: titleOfPrompt(title ?? prompt),
      startedAt: runs.startedAt(),
      socket: basename(socket),
      fromForeground: start.session.kind !== "aside",
      startedBy,
    });
  }

  async function costOf({ watches, runs }: Resident) {
    await watches.stopAll().catch(() => {});
    try {
      const { cost } = await runs.conversation.figures();
      return { cost };
    } catch {
      return undefined;
    }
  }

  return {
    task: () => task?.id,
    isRunning: () => resident?.runs.isRunning() === true,
    isBusy: () => resident?.runs.isBusy() === true,
    isAsking: () => asked.length > 0,
    sayAsking,
    compactWhileWaiting,
    notifies: async () => app.notifies && (await app.settings.isOn("notifications")),
    title: titleOf,
    isScheduled: () => resident?.runs.isScheduled() === true,
    async work() {
      const status = await resident?.agent.status();
      return { jobs: status?.jobs ?? [], schedules: status ? ticking(status.schedules) : [] };
    },
    conversation: () => present(resident).runs.conversation,
    watches: () => present(resident).watches,
    stopWatches: () => void resident?.watches.stopAll().catch(() => {}),

    opening() {
      waiting?.abort();
      const { model, runs } = present(resident);
      const kept = draft ? { text: draft, isRunning: runs.isRunning() } : undefined;
      draft = "";
      const compacted = unseen;
      unseen = undefined;
      return { kind: "opened", model, thinking: runs.thinking(), firstLine, draft: kept, compacted } as const;
    },

    async claim(start: Start) {
      const claim = await claimPlace(app, start.place, start.session, { offersWaysOut: start.offersWaysOut });
      claimed = { claim, start };
      const { path, becomesCurrent } = claim.session;
      return { kind: "claimed", session: path, becomesCurrent } as const;
    },

    async open({ model, announce }: Open): Promise<Answers["open"]> {
      const { claim, start } = present(claimed);
      if (task) throw new Error("This task keeps its model");
      await closeAgent();
      const isToldByTheEnd = ({ isLast }: ScheduleRun) => isLast && task !== undefined && !screen.isWatched();
      const how = { session: start.session, announce, person: start.person, isToldByTheEnd };
      const { thinking, open } = await prepareAgent(app, claim, model, how);
      const agent = await open();
      saveHostAddress(claim.session.path, basename(socket));
      const { levels, chosen, inEffect } = thinking;
      const offered = { levels, chosen, inEffect };
      const runs = hostedConversation(agent, {
        measures: start.measures,
        thinking: offered,
        onIdle() {
          isWatched = screen.isWatched();
          sayWaiting(runs);
          compactWhileWaiting();
          onIdle();
        },
      });
      resident = { agent, runs, watches: serveWatches(runs.conversation), model };
      void followAsked(agent).catch(() => {});
      const { jobs, isTelling } = await agent.status();
      if (jobs.length > 0 || isTelling) runs.followJobs();
      return { hasUnfinishedRun: agent.hasUnfinishedRun, thinking: offered };
    },

    close: closeAgent,

    async background({ draft: unsent, pending, title, startedBy }: BecomeTask) {
      if (startedBy) markStartedByAgent(present(claimed).claim.session.path);
      const current = present(resident);
      const { runs } = current;
      await runs.conversation.startSchedules();
      if (pending !== undefined) {
        await runs.conversation.submit({ text: pending, delivery: runs.isRunning() ? "followUp" : "prompt" });
      }
      draft = unsent;
      if (pending === undefined && !runs.isBusy() && runs.isScheduled()) hasSaidWaiting = true;
      task ??= await becomeTask(current, { title, startedBy });
      sayAsking();
      sayWaiting(runs);
      compactWhileWaiting();
      return task.id;
    },

    async finish(ending: Exclude<HostEnding, "abandoned">) {
      const last = resident;
      const owned = task;
      let figures: Awaited<ReturnType<typeof costOf>>;
      try {
        if (last) await within(CLEAN_UP_WAIT_MS, last.runs.conversation.pauseSchedules());
        if (ending === "stopped" && last) await within(CLEAN_UP_WAIT_MS, last.runs.stop());
        if (last) {
          await within(CLEAN_UP_WAIT_MS, last.agent.stopJobs(ending === "stopped" ? "user" : "end"));
          figures = await costOf(last);
        }
        await within(CLEAN_UP_WAIT_MS, closeAgent());
        claimed?.claim[Symbol.dispose]();
      } finally {
        if (owned && last) {
          const outcome = ending === "stopped" ? ({ kind: "stopped" } as const) : last.runs.outcome();
          if (isWatched || ending === "stopped") store.markSeen(owned.id);
          owned.end({ ...outcome, at: Date.now(), figures });
          if (!isWatched && outcome.kind !== "stopped") {
            await app.alert(endedTaskAlert(owned.id, outcome.kind, titleOf(owned.id)));
          }
          owned[Symbol.dispose]();
        }
      }
    },
  };
}

export type HostRun = ReturnType<typeof createHostRun>;
