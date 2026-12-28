import { basename, dirname } from "node:path";
import { eachChange } from "~/agent/changes.ts";
import type { ScheduleRun } from "~/agent/schedules/schedules.ts";
import { ticking } from "~/agent/schedules/status.ts";
import { closeAfter } from "~/agent/close-after.ts";
import type { Conversation, EntryId } from "~/agent/conversation.ts";
import { serveWatches } from "~/agent/serve-conversation.ts";
import { type AppOptions, openApp } from "~/app.ts";
import { claimPlace, type PlaceClaim } from "~/commands/run/place-claim.ts";
import { openLocal } from "~/commands/run/prepare-agent.ts";
import { endedTaskAlert } from "~/commands/host/alerts.ts";
import type { HostEnding } from "~/commands/host/host-life.ts";
import type { HostScreen } from "~/commands/host/host-screen.ts";
import { type HostedConversation, hostedConversation } from "~/commands/host/hosted-conversation.ts";
import { taskAlerts } from "~/commands/host/task-alerts.ts";
import { waitingCompaction } from "~/commands/host/waiting-compaction.ts";
import type { ModelChoice } from "~/config/settings.ts";
import { markStartedByAgent, markStartedInBackground, markUsedInTab } from "~/sessions/background-sessions.ts";
import { saveHostAddress } from "~/sessions/host-address.ts";
import { currentSessionNow, NO_SESSION, saveCurrentSession } from "~/sessions/current-session.ts";
import { sessionIds } from "~/sessions/session-ids.ts";
import { within } from "~/support/socket-messages.ts";
import { deliveryLines } from "~/commands/tasks/delivery-lines.ts";
import { type HostJob, hostJob } from "~/commands/host/host-job.ts";
import { hiddenFrom } from "~/commands/host/hidden-from.ts";
import { type CopyPlan, type JobPlan, planJob } from "~/jobs/plan.ts";
import { undoStore } from "~/undo/history.ts";
import { lastExchangeOf } from "~/sessions/session-summary.ts";
import { oneLine } from "~/console/rendering/one-line.ts";
import type { Answers, BecomeTask, Open, Start, WorksIn } from "~/tasks/protocol.ts";
import { type TaskEnd, titleOfPrompt } from "~/tasks/record.ts";
import { type OwnedTask, openTaskStore } from "~/tasks/store.ts";
import { taskTitle } from "~/commands/tasks/title.ts";

const CLEAN_UP_WAIT_MS = 5000;

function firstReportLine(session: string) {
  const answer = lastExchangeOf(session).findLast(({ kind }) => kind === "answer")?.text ?? "";
  return oneLine(
    answer
      .trim()
      .split("\n")[0]
      ?.replace(/^#+\s*|\*\*/g, "") ?? "",
  );
}

type Resident = {
  agent: Conversation;
  runs: HostedConversation;
  watches: ReturnType<typeof serveWatches>;
  model: ModelChoice;
};

type Ending = Exclude<HostEnding, "abandoned">;

type Figures = TaskEnd["figures"];

type Shutdown = { ending: Ending; last: Resident | undefined; figures: Figures };

export type HostRunOptions = {
  options: AppOptions;
  screen: HostScreen;
  socket: string;
  onIdle: () => void;
  onBroken: () => void;
};

export function createHostRun({ options, screen, socket, onIdle, onBroken }: HostRunOptions) {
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
  let plan: JobPlan | undefined;
  let job: HostJob | undefined;
  let broken: string | undefined;
  function subjectOf(id: number) {
    const record = store.read(id);
    if (record) return record;
    const { claim } = present(claimed);
    return { session: claim.session.path, folder: claim.place.cwd, title: `Task ${id}` };
  }
  const titleOf = (id: number) => taskTitle(subjectOf(id));
  const alerts = taskAlerts({ alert: app.alert, subjectOf });
  const compaction = waitingCompaction({ clock: app.clock, isWatched: screen.isWatched });

  function compactWhileWaiting() {
    if (!resident || !task || screen.isWatched()) return compaction.stop();
    compaction.start(resident.agent);
  }

  function sayAsking() {
    if (task && !screen.isTaken()) alerts.sayAsking(task.id);
  }

  const followAsked = (agent: Conversation) =>
    eachChange(
      (...after) => agent.questions(...after),
      (questions) => {
        alerts.asks(questions.map((question) => question.id));
        sayAsking();
      },
    );

  function sayWaiting(runs = resident?.runs) {
    if (!task || !runs || runs.isBusy() || !runs.isScheduled()) return;
    alerts.sayWaiting(task.id, { isWatched: screen.isWatched(), isSeen: runs.wasSeen() });
  }

  function present<T>(value: T | undefined) {
    if (value === undefined) throw new Error("This task has not started yet");
    return value;
  }

  async function closeAgent() {
    compaction.stop();
    const closing = resident;
    resident = undefined;
    alerts.asks([]);
    if (!closing) return;
    await closing.watches.stopAll().catch(() => {});
    await closing.agent[Symbol.asyncDispose]();
  }

  async function becomeTask({ runs }: Resident, { title, startedBy }: Pick<BecomeTask, "title" | "startedBy">) {
    const copy = plan?.kind === "copy" ? plan.name : undefined;
    const { claim, start } = present(claimed);
    const { sessions, cwd } = claim.place;
    const session = claim.session.path;
    const prompt = runs.prompt() ?? (await runs.conversation.lastExchange())?.sent ?? "";
    markStartedInBackground(session);
    if (start.session.kind !== "aside") markUsedInTab(session);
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
      copy,
    });
  }

  async function openResident(model: ModelChoice, announce: boolean): Promise<Answers["open"]> {
    const { claim, start } = present(claimed);
    const isToldByTheEnd = ({ isLast }: ScheduleRun) => {
      if (!isLast) return false;
      const isLeftToTheEnd = task !== undefined && !screen.isWatched();
      if (!isLeftToTheEnd) resident?.runs.told();
      return isLeftToTheEnd;
    };
    const how = { session: start.session, announce, person: start.person, isToldByTheEnd, job: plan };
    const hosted = { ...how, taskNumber: () => task?.id, isWatched: screen.isWatched };
    const { thinking, conversation: agent } = await openLocal(app, claim, model, hosted);
    const { levels, chosen, inEffect } = thinking;
    const offered = { levels, chosen, inEffect };
    let runs: HostedConversation;
    try {
      saveHostAddress(claim.session.path, basename(socket));
      runs = hostedConversation(agent, {
        measures: start.measures,
        thinking: offered,
        onIdle() {
          job?.idle();
          rest(runs);
        },
      });
      resident = { agent, runs, watches: serveWatches(runs.conversation), model };
    } catch (error) {
      const told = { clock: app.clock, warn: app.terminal.warn };
      await closeAfter(error, () => agent[Symbol.asyncDispose](), told);
      throw error;
    }
    void followAsked(agent).catch(() => {});
    const { jobs, isTelling } = await agent.status();
    if (jobs.length > 0 || isTelling) runs.followJobs();
    return { hasUnfinishedRun: agent.hasUnfinishedRun, thinking: offered };
  }

  function rest(runs: HostedConversation) {
    sayWaiting(runs);
    compactWhileWaiting();
    onIdle();
  }

  function jobFor(owned: OwnedTask, copy: CopyPlan) {
    const { claim } = present(claimed);
    const session = claim.session.path;
    const { title = "", startedAt = Date.now() } = store.read(owned.id) ?? {};
    return hostJob({
      home: app.home.directory,
      plan: copy,
      undo: undoStore(claim.place.sessions),
      hidden: () => hiddenFrom(app, claim.place.sessions),
      run: { id: `job-${copy.name}`, folder: copy.original, session, title, startedAt },
      branch: `slash/task-${owned.id}`,
      runs: () => present(resident).runs,
      save: owned.deliver,
      tell: (delivery) => {
        for (const text of deliveryLines(delivery)) screen.tell({ kind: "delivered", text });
      },
      onSettled: () => resident && rest(resident.runs),
      onBroken: (reason) => {
        broken = reason;
        onBroken();
      },
    });
  }

  function startCopying(owned: OwnedTask, copy: CopyPlan, pending: string | undefined) {
    job = jobFor(owned, copy);
    void job.start(async (failure) => {
      if (failure !== undefined) await reopenInPlace();
      if (pending !== undefined) await submitPrompt(present(resident).runs, pending);
    });
  }

  async function reopenInPlace() {
    const { model } = present(resident);
    await closeAgent();
    plan = { kind: "inPlace" };
    await openResident(model, false);
    await present(resident).runs.conversation.startSchedules();
  }

  const submitPrompt = (runs: HostedConversation, text: string) =>
    runs.conversation.submit({ text, delivery: runs.isRunning() ? "followUp" : "prompt" });

  async function costOf({ watches, runs }: Resident) {
    await watches.stopAll().catch(() => {});
    try {
      const { cost, blockedInAll, notRunInAll: notRun } = await runs.conversation.figures({ card: false });
      return { cost, ...(blockedInAll ? { blocked: blockedInAll, notRun } : {}) };
    } catch {
      return undefined;
    }
  }

  async function stopAgent(last: Resident, ending: Ending): Promise<Figures> {
    await within(CLEAN_UP_WAIT_MS, last.runs.conversation.pauseSchedules());
    if (ending === "stopped") await within(CLEAN_UP_WAIT_MS, last.runs.stop());
    await within(CLEAN_UP_WAIT_MS, last.agent.stopJobs(ending === "stopped" ? "user" : "end"));
    return costOf(last);
  }

  async function endTask(owned: OwnedTask, { ending, last, figures }: Shutdown) {
    if (broken !== undefined) return endBroken(owned, broken, last);
    if (!last) return;
    const outcome = ending === "stopped" ? ({ kind: "stopped" } as const) : last.runs.outcome();
    await job?.conclude();
    const wasSeen = last.runs.wasSeen();
    if (wasSeen || ending === "stopped") store.markSeen(owned.id);
    owned.end({ ...outcome, at: Date.now(), figures });
    if (!wasSeen && !last.runs.wasTold() && outcome.kind !== "stopped") {
      const said = plan && outcome.kind === "finished" ? firstReportLine(present(claimed).claim.session.path) : "";
      await app.alert(endedTaskAlert(subjectOf(owned.id), outcome.kind, said));
    }
    owned[Symbol.dispose]();
  }

  async function endBroken(owned: OwnedTask, reason: string, last: Resident | undefined) {
    owned.end({ kind: "failed", reason, at: Date.now() });
    if (!screen.isWatched() && !last?.runs.wasSeen()) await app.alert(endedTaskAlert(subjectOf(owned.id), "failed"));
    owned[Symbol.dispose]();
  }

  return {
    task: () => task?.id,
    isRunning: () => resident?.runs.isRunning() === true,
    isBusy: () => resident?.runs.isBusy() === true || job?.isBusy() === true,
    isAsking: alerts.isAsking,
    sayAsking,
    sayWaiting: () => sayWaiting(),
    compactWhileWaiting,
    notifies: async () => app.notifies && (await app.settings.isOn("notifications")),
    title: titleOf,
    seen: (through: EntryId) => resident?.runs.see(through),
    isScheduled: () => resident?.runs.isScheduled() === true,
    async work() {
      const status = await resident?.agent.status();
      return { jobs: status?.jobs ?? [], schedules: status ? ticking(status.schedules) : [] };
    },
    conversation: () => present(resident).runs.conversation,
    watches: () => present(resident).watches,
    stopWatches: () => void resident?.watches.stopAll().catch(() => {}),

    opening() {
      compaction.stop();
      const { model, runs } = present(resident);
      const kept = draft ? { text: draft, isRunning: runs.isRunning() } : undefined;
      draft = "";
      const compacted = compaction.takeUnseen();
      return { kind: "opened", model, thinking: runs.thinking(), firstLine, draft: kept, compacted } as const;
    },

    async claim(start: Start) {
      const claim = await claimPlace(app, start.place, start.session, { offersWaysOut: start.offersWaysOut });
      claimed = { claim, start };
      const { path, becomesCurrent } = claim.session;
      return { kind: "claimed", session: path, becomesCurrent } as const;
    },

    async open({ model, announce, asJob }: Open): Promise<Answers["open"]> {
      const { claim } = present(claimed);
      if (task) throw new Error("This task keeps its model");
      await closeAgent();
      const isGlobal = claim.place.kind === "global";
      plan = asJob ? await planJob({ folder: claim.place.cwd, home: app.home.directory, isGlobal }) : undefined;
      return openResident(model, announce);
    },

    close: closeAgent,

    keepDraft(unsent: string) {
      draft = unsent;
    },

    async background({ draft: unsent, pending, title, startedBy }: BecomeTask) {
      if (startedBy) markStartedByAgent(present(claimed).claim.session.path);
      const current = present(resident);
      const { runs } = current;
      await runs.conversation.startSchedules();
      const copying = plan?.kind === "copy" && !task ? plan : undefined;
      if (pending !== undefined && !copying) await submitPrompt(runs, pending);
      draft = unsent;
      if (pending === undefined && !runs.isBusy() && runs.isScheduled()) alerts.skipWaiting();
      task ??= await becomeTask(current, { title: title ?? pending, startedBy });
      if (copying) startCopying(task, copying, pending);
      sayAsking();
      sayWaiting(runs);
      compactWhileWaiting();
      const worksIn: WorksIn | undefined = plan && (plan.kind === "copy" ? "copy" : "folder");
      return { task: task.id, worksIn };
    },

    doing: () => job?.doing(),
    ready: async () => void (await job?.settled()),

    async finish(ending: Ending) {
      if (ending === "stopped") job?.abort();
      await job?.settled();
      const last = resident;
      const owned = task;
      let figures: Figures;
      try {
        if (last) figures = await stopAgent(last, ending);
        await within(CLEAN_UP_WAIT_MS, closeAgent());
        claimed?.claim[Symbol.dispose]();
      } finally {
        if (owned) await endTask(owned, { ending, last, figures });
      }
    },
  };
}

export type HostRun = ReturnType<typeof createHostRun>;
