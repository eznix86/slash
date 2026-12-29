import { basename } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import type { ScheduleRun } from "~/agent/schedules/schedules.ts";
import { closeAfter } from "~/agent/close-after.ts";
import { localConversation } from "~/agent/local-conversation.ts";
import { openAgent } from "~/agent/open-agent.ts";
import { requestedModels, subagentDefault, summaryDefault } from "~/agent/subagents/model.ts";
import type { App } from "~/app.ts";
import { openMachines } from "~/agent/machines/open-machines.ts";
import { openMachineStore } from "~/machines/store.ts";
import { agentTasks } from "~/commands/tasks/agent-tasks.ts";
import { scheduleAlert } from "~/commands/host/alerts.ts";
import { openAllowed } from "~/config/allowed.ts";
import { underHome } from "~/config/home.ts";
import { COMMAND_NAME } from "~/config/name.ts";
import { type ModelChoice, modelKey } from "~/config/settings.ts";
import { chosenJudge } from "~/models/judge-models.ts";
import { chosenInspector } from "~/models/inspect-models.ts";
import { thinkingFor } from "~/models/thinking.ts";
import type { SessionPick } from "~/sessions/choose-session.ts";
import { saveCurrentSession } from "~/sessions/current-session.ts";
import type { Place } from "~/sessions/place.ts";
import { sessionNameFile } from "~/sessions/session-name.ts";
import { openTodoList } from "~/todos/store.ts";
import { memoryFor } from "~/commands/stored/memory.ts";
import { isCopyFolder, type JobPlan, projectFolderOf } from "~/jobs/plan.ts";
import type { PlaceClaim } from "~/commands/run/place-claim.ts";

type Preparation = {
  session: SessionPick;
  announce: boolean;
  person: boolean;
  isToldByTheEnd?: (run: ScheduleRun) => boolean;
  job?: JobPlan;
  taskNumber?: () => number | undefined;
  isWatched?: () => boolean;
};

export async function openLocal(
  app: App,
  claim: PlaceClaim,
  model: ModelChoice,
  { session, announce, person, isToldByTheEnd, job, taskNumber, isWatched }: Preparation,
) {
  const { terminal } = app;
  const { place } = claim;
  const thinking = await thinkingAtStart(app, model, (chosen) => {
    if (announce) terminal.intro(firstLine(place, model, session, chosen));
  });
  app.catalog.think(model, thinking.chosen);

  const machines = await openMachines(app.home, terminal.warn);
  const agent = await openAgent(
    {
      session: claim.session.path,
      cwd: job?.kind === "copy" ? job.work : place.cwd,
      job: job && jobSettingOf(job),
      isLeftCopy: (folder) => isCopyFolder(app.home.directory, folder),
      folderHome: place.kind === "global" ? undefined : place.sessions,
      blockedFolder: place.sessions,
      taskNumber,
      isWatched,
      copy: job?.kind === "copy" ? { original: job.original, copy: job.copy } : undefined,
      todos: openTodoList(place.sessions),
      memory: memoryFor(place, app.home),
      sessionName: sessionNameFile(claim.session.path),
      followsCwd: place.kind === "global",
      models: app.catalog.models,
      model,
      thinking: thinking.chosen,
      homeInstructions: app.home.instructionsFile,
      warn: terminal.warn,
      requestedModel: requestedModels(app),
      modelList: { catalog: app.catalog, subagentModel: (kind) => app.settings.savedModelOf(`${kind}-model`) },
      subagentModel: subagentDefault({ settings: app.settings, requested: requestedModels(app) }),
      summaryModel: summaryDefault({ settings: app.settings, requested: requestedModels(app) }),
      scheduleRan(run) {
        if (!isToldByTheEnd?.(run))
          void app.alert(scheduleAlert(run, { session: claim.session.path, folder: place.cwd }));
      },
      clock: app.clock,
      search: app.search,
      machines,
      machineStore: openMachineStore(app.home),
      tasks: agentTasks(app, {
        session: claim.session.path,
        place: place.kind,
        projectFolder: job?.kind === "copy" ? (folder) => projectFolderOf(job, folder) : undefined,
      }),
      guard: guardOf(app, person, model),
      compaction: compactionSettingsOf(app),
      longCache: session.kind !== "aside",
    },
    context,
  );
  try {
    if (claim.session.becomesCurrent) saveCurrentSession(place.sessions, basename(claim.session.path));
    const conversation = localConversation(agent, {
      contextWindow: app.catalog.models.getModel(model.provider, model.modelId)?.contextWindow,
      think: (level) => app.catalog.think(model, level),
      warn: terminal.warn,
    });
    return { thinking, conversation };
  } catch (error) {
    const told = { clock: app.clock, warn: terminal.warn };
    await closeAfter(error, () => agent[Symbol.asyncDispose](), told);
    throw error;
  }
}

const jobSettingOf = (plan: JobPlan) =>
  plan.kind === "copy" ? { kind: plan.kind, original: plan.inOriginal, work: plan.work } : { kind: plan.kind };

const guardOf = (
  { settings, catalog, home, judgeTable, inspectFrom }: App,
  person: boolean,
  { provider }: ModelChoice,
) => ({
  person,
  judging: () => chosenJudge({ catalog, settings, judgeTable }, provider),
  inspect: {
    home: home.directory,
    isOn: () => settings.isOn("inspect"),
    inspector: () => chosenInspector({ catalog, settings, judgeTable }, provider),
    from: inspectFrom,
  },
  allowed: openAllowed(home.allowedFile, home.allowedLockFile),
  sandbox: {
    mode: () => settings.optionOf("sandbox"),
    isByDefault: async () => (await settings.savedOption("sandbox")) === undefined,
    slashHome: home.directory,
  },
  asksBeforeRisky: () => settings.isOn("ask-first"),
  costLimit: () => settings.costLimit(),
});

const compactionSettingsOf = ({ settings }: App) => ({
  at: () => settings.compactAt(),
  idleAbove: () => settings.compactWhenIdle(),
});

async function thinkingAtStart(app: App, model: ModelChoice, loading?: (chosen?: ModelThinkingLevel) => void) {
  const saved = await app.settings.thinkingLevels();
  let thinking = thinkingFor(app.catalog, model, saved);
  await app.catalog.load(model, () => {
    thinking = thinkingFor(app.catalog, model, saved);
    loading?.(thinking.chosen);
  });
  return thinking;
}

function firstLine(place: Place, model: ModelChoice, session: SessionPick, thinking: string | undefined) {
  const name = place.kind === "global" ? `${COMMAND_NAME} global` : COMMAND_NAME;
  const isNew = session.kind === "new" || session.kind === "aside" || (session.kind === "tab" && session.isNew);
  const added = isNew ? " · new session" : "";
  const level = thinking ? ` · ${thinking}` : "";
  return `${name} in ${underHome(place.cwd)} · ${modelKey(model)}${level}${added}`;
}
