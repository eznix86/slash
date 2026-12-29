import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import { join } from "node:path";
import type { AssistantMessage, ModelThinkingLevel } from "@earendil-works/pi-ai";
import type { Models } from "@earendil-works/pi-ai/models";
import {
  createRegistry,
  defineExtension,
  type Extension,
  Harness,
  type HookRegistration,
  LiveDoc,
  ProviderDoc,
  section,
  recordUsage,
} from "@earendil-works/pi-durable";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { openNodeJsonlStorage } from "@earendil-works/pi-durable/storage/jsonl/node";
import { CodingTools } from "~/agent/coding-tools.ts";
import { createSchedules, type ScheduleRun } from "~/agent/schedules/schedules.ts";
import type { Clock } from "~/support/clock.ts";
import { messageOf } from "~/support/message-of.ts";
import { restoreOnExit } from "~/support/restore-on-exit.ts";
import { zoneAtStart } from "~/support/zone.ts";
import { createConversationJobs } from "~/agent/jobs/conversation-jobs.ts";
import { closeAfter } from "~/agent/close-after.ts";
import { compactionFor, crowdedContext } from "~/agent/compaction.ts";
import { createCompactor } from "~/agent/compactor.ts";
import { endCommands } from "~/agent/end-commands.ts";
import { hiddenTools } from "~/agent/hidden-tools.ts";
import { instructionFiles } from "~/agent/instructions.ts";
import { ownLimits } from "~/agent/own-limits.ts";
import { machineManagement } from "~/agent/machines/managing.ts";
import { machineInstructions, machineTools } from "~/agent/machines/tools.ts";
import { keptMemoryNote } from "~/agent/memory-note.ts";
import { memoryTools } from "~/agent/memory-tool.ts";
import { type ModelList, modelTools } from "~/agent/model-tool.ts";
import { nameTools, type SessionName } from "~/agent/name-tool.ts";
import { watchRequests } from "~/agent/model-requests.ts";
import { summaryRequests } from "~/agent/summary-requests.ts";
import { createAsking, type Guard } from "~/agent/questions/asking.ts";
import { subagents } from "~/agent/subagents/extensions.ts";
import type { ModelRequest, SubagentDefault, SummaryDefault } from "~/agent/subagents/model.ts";
import { COMMAND_NAME, spelled } from "~/config/name.ts";
import type { ModelChoice } from "~/config/settings.ts";
import { type TaskControls, taskTools } from "~/agent/tasks/tool.ts";
import { createTerminals } from "~/agent/terminals/terminals.ts";
import { terminalTools } from "~/agent/terminals/tool.ts";
import { todoReminder } from "~/agent/todo-reminder.ts";
import { todoTools } from "~/agent/todo-tool.ts";
import { jobExtension, type JobSetting } from "~/agent/job-section.ts";
import { keepForUndo, noUndo } from "~/agent/undo-keeping.ts";
import { type Network, systemNetwork } from "~/agent/web/network.ts";
import { webTools } from "~/agent/web/tools.ts";
import { freeSearch, type SearchSetup } from "~/agent/web/search-setup.ts";
import type { TodoStore } from "~/todos/store.ts";
import type { Memory } from "~/memory/store.ts";
import type { MachineStore } from "~/machines/store.ts";
import { type Machines, machinesFrom } from "~/agent/machines/open-machines.ts";
import type { Live } from "~/agent/live.ts";
import type { QuestionDesk } from "~/agent/questions/desk.ts";
import { sandboxQuestion } from "~/agent/questions/sandbox.ts";
import { subagentSandbox } from "~/agent/sandbox-bash.ts";
import type { Copy } from "~/sandbox/hidden.ts";
import { RULES_FILE } from "~/sandbox/rule-files.ts";
import { type Runtime, systemRuntime } from "~/sandbox/runtime.ts";
import { blockedList } from "~/sandbox/blocked-list.ts";
import { createSandbox } from "~/sandbox/sandbox.ts";
import { sandboxNote } from "~/agent/sandbox-note.ts";

function introduction(cwd: string | undefined) {
  return `You are a coding agent working in ${cwd}. Use the tools to read, change and run code. Be concise.`;
}

function toolDefinitions(extensions: Extension[]) {
  const tools = extensions.flatMap((extension) => extension.tools ?? []);
  return JSON.stringify(tools.map(({ name, description, parameters }) => ({ name, description, parameters })));
}

type MemoryNote = Awaited<ReturnType<typeof keptMemoryNote>>;

function workspace(
  instructions: ReturnType<typeof instructionFiles>,
  folder: string,
  memory: MemoryNote | undefined,
  sandbox: () => Promise<string | undefined>,
  hooks: HookRegistration[],
) {
  return defineExtension({
    name: "workspace",
    hooks,
    sections: [
      section("workspace", ({ agent }) => introduction(agent.cwd), { tag: false }),
      section("agents-files", ({ agent }) => instructions(agent.cwd ?? folder), { tag: false }),
      section("memory", () => memory?.(), { tag: false }),
      section("sandbox", sandbox, { tag: false }),
    ],
  });
}

function executionEnvs(folder: string) {
  const byFolder = new Map<string, NodeExecutionEnv>();
  return {
    at(cwd = folder) {
      const env = byFolder.get(cwd) ?? new NodeExecutionEnv({ cwd, shellEnv: zoneAtStart });
      byFolder.set(cwd, env);
      return env;
    },
    all: () => [...byFolder.values()],
  };
}

export type AgentOptions = {
  session: string;
  cwd: string;
  models: Models;
  model: ModelChoice;
  thinking?: ModelThinkingLevel;
  homeInstructions: string;
  warn: (message: string) => void;
  followsCwd: boolean;
  folderHome?: string;
  copy?: Copy;
  todos: TodoStore;
  memory?: Memory;
  sessionName?: SessionName;
  requestedModel?: ModelRequest;
  modelList?: ModelList;
  subagentModel?: SubagentDefault;
  summaryModel?: SummaryDefault;
  scheduleRan?: (run: ScheduleRun) => void;
  clock: Clock;
  tasks?: TaskControls;
  network?: Network;
  search?: SearchSetup;
  machines?: Machines;
  machineStore?: MachineStore;
  guard?: Guard;
  longCache?: boolean;
  job?: JobSetting;
  taskNumber?: () => number | undefined;
  isWatched?: () => boolean;
  blockedFolder?: string;
  isLeftCopy?: (folder: string) => boolean;
  compaction?: { at: () => Promise<number | undefined>; idleAbove: () => Promise<number | "off"> };
};

const NO_COMPACTION_SETTINGS = { at: async () => undefined, idleAbove: async () => "off" as const };

const UNGUARDED: Guard = { person: false, asksBeforeRisky: async () => false, costLimit: async () => undefined };

type Confining = {
  project: string | undefined;
  ruleFiles: string[];
  copy: Copy | undefined;
  isOn: () => Promise<boolean>;
  desk: QuestionDesk;
  warn: (message: string) => void;
  isWatched: () => boolean;
  blockedFolder: string | undefined;
  taskNumber?: () => number | undefined;
};

type MadeFor = { folderHome: string | undefined; isJob: boolean; runtime: Runtime };

function confining({ sandbox }: Guard, { folderHome, isJob, runtime }: MadeFor) {
  const places = sandbox && [sandbox.slashHome, ...(folderHome === undefined ? [] : [folderHome])];
  async function isWanted() {
    const chosen = await sandbox?.mode();
    return chosen === "on" || (chosen === "background" && isJob);
  }
  return {
    ruleFiles: places?.map((place) => join(place, RULES_FILE)) ?? [],
    isWanted,
    async isOn() {
      if (runtime.hasFailed?.() && (await sandbox?.isByDefault?.())) return false;
      return isWanted();
    },
  };
}

type Running = Confining & { runtime: Runtime; approvedFor: (command: string) => string[] };

function sandboxFor({ person, sandbox }: Guard, confining: Running) {
  const { runtime, approvedFor, project, ruleFiles, copy, isOn, desk, warn, isWatched, blockedFolder, taskNumber } =
    confining;
  if (!sandbox) return undefined;
  const list = blockedFolder === undefined ? undefined : blockedList(blockedFolder);
  return createSandbox({
    runtime,
    approvedFor,
    isByDefault: sandbox.isByDefault,
    slashHome: sandbox.slashHome,
    project,
    ruleFiles,
    copy,
    person: () => person && isWatched(),
    noteBlocked: list && ((block) => list.add({ ...block, task: taskNumber?.() })),
    isOn,
    granted: async (context) => [...(await desk.everywhere()).keys, ...(await desk.granted(context))],
    ask: sandboxQuestion(desk),
    warn,
  });
}

export async function openAgent(options: AgentOptions, context: Context) {
  const { session, cwd, models, model, homeInstructions, warn, followsCwd, todos, clock } = options;
  const thinkingLevel = options.thinking ?? null;
  const contextWindow = models.getModel(model.provider, model.modelId)?.contextWindow;
  if (contextWindow === undefined) {
    throw new Error(`Unknown model: ${model.provider}/${model.modelId}. See ${spelled("models")}.`);
  }
  const opened: Live = { harness: () => harness, root: () => root };
  const registry = createRegistry();
  const instructions = instructionFiles({ homeFile: homeInstructions, warn });
  const envs = executionEnvs(cwd);
  const undo =
    options.job?.kind === "copy"
      ? noUndo()
      : keepForUndo({
          session,
          folder: cwd,
          isGlobal: followsCwd,
          warn,
          clock,
          env: envs.at,
          ...opened,
          jobs: () => jobs,
        });
  const memory = options.memory && (await keptMemoryNote(options.memory, warn));
  const guard = options.guard ?? UNGUARDED;
  const runtime = systemRuntime();
  const confined = confining(guard, { folderHome: options.folderHome, isJob: options.job !== undefined, runtime });
  const aboutSandbox = sandboxNote(confined);
  const project = followsCwd ? undefined : cwd;
  const slashHome = guard.sandbox?.slashHome ?? "";
  const noted = options.blockedFolder === undefined ? undefined : blockedList(options.blockedFolder);
  let notRun = 0;
  const ownRules = { ruleFiles: confined.ruleFiles, isOn: confined.isWanted, isUp: confined.isOn };
  const limits = ownLimits({ ...ownRules, slashHome, project, copy: options.copy });
  const approved = new Map<string, string[]>();
  const hidden = hiddenTools(limits, cwd);
  const shared = workspace(instructions, cwd, memory, aboutSandbox, undo.hooks);
  const machines = options.machines ?? machinesFrom([]);
  const asking = createAsking({
    guard,
    folder: cwd,
    isGlobal: followsCwd,
    ...opened,
    terminals: () => terminals,
    isScheduledRun: (context) => schedules.isAnswering(context),
    machines,
    requested: options.requestedModel,
    warn,
    isJob: options.job !== undefined,
    isConfined: confined.isOn,
    limits: {
      ...limits,
      async read() {
        await sandbox?.isActive();
        return limits.read();
      },
    },
    network: options.network ?? systemNetwork,
    isWatched: options.isWatched,
    noteUnrun:
      noted &&
      (async (block) => {
        const isNew = await noted.add({ ...block, task: options.taskNumber?.() });
        if (isNew && block.kind === "inspect") notRun++;
      }),
    approve: (command, hosts) => approved.set(command, hosts),
  });
  const sandbox = sandboxFor(guard, {
    runtime,
    approvedFor(command: string) {
      const hosts = approved.get(command) ?? [];
      approved.delete(command);
      return hosts;
    },
    project,
    copy: options.copy,
    ...confined,
    desk: asking.desk,
    warn,
    isWatched: options.isWatched ?? (() => true),
    blockedFolder: options.blockedFolder,
    taskNumber: options.taskNumber,
  });
  const chosen = options.compaction ?? NO_COMPACTION_SETTINGS;
  let compactAt: number | undefined;
  let usersSession: string | undefined;
  const longCache = options.longCache ?? true;
  const compactor = createCompactor({
    ...opened,
    jobs: () => jobs,
    desk: asking.desk,
    models,
    model,
    longCache,
    clock,
    idleAbove: chosen.idleAbove,
  });
  const schedules = createSchedules({
    desk: asking.desk,
    session,
    clock,
    warn,
    ran: options.scheduleRan,
    ...opened,
  });
  const beside = () => terminals.infos();
  const reach = machineTools(machines);
  const jobs = createConversationJobs({
    session,
    schedules,
    ...opened,
    machines,
    working: undo.working,
    beside,
    sandbox,
    inspections: asking.inspections,
  });
  const terminals = createTerminals({ ...opened, changed: jobs.changed, warn });
  const reached = { network: options.network ?? systemNetwork, clock, refusal: limits.siteRefusal };
  const web = webTools(reached, options.search ?? freeSearch(clock), warn);
  const lookup = options.modelList && modelTools(options.modelList);
  const confinement = subagentSandbox(sandbox);
  const { offered, ownToSubagents } = subagents({
    lookup,
    web,
    guards: [hidden, ...asking.everywhere, confinement],
    workspace: shared,
    machines: reach,
    requested: options.requestedModel,
    preferred: options.subagentModel,
    takeSlot: jobs.takeSlot,
    front: jobs.frontAgents,
    startInBackground: jobs.startAgent,
    compactionFor: (window) => compactionFor(window, compactAt),
    child: async (id, context) => (await harness.conversation(id, context))!,
  });
  const tasks =
    options.tasks &&
    taskTools({ controls: options.tasks, requested: options.requestedModel, isScheduledRun: schedules.isAnswering });
  const toolSets = [
    CodingTools,
    todoTools(todos),
    todoReminder(todos),
    offered,
    ...jobs.extensions,
    schedules.extension,
    web,
    terminalTools(terminals),
    asking.mainOnly,
    reach,
  ];
  if (tasks) toolSets.push(tasks);
  if (lookup) toolSets.push(lookup);
  if (options.machineStore) {
    const isOffered = machines.saved.length > 0;
    const { desk } = asking;
    const managing = { desk, person: guard.person, store: options.machineStore, machines, isOffered };
    toolSets.push(machineManagement(managing));
  }
  if (options.memory) toolSets.push(memoryTools(options.memory));
  if (options.sessionName) toolSets.push(nameTools(options.sessionName));
  if (options.job) toolSets.push(jobExtension(options.job));
  const extensions = [...toolSets, hidden, ...asking.everywhere, shared];
  for (const extension of new Set([...extensions, ...ownToSubagents, confinement])) registry.install(extension);

  const sentWithEveryRequest = [
    introduction(cwd),
    await instructions(cwd),
    await memory?.(),
    await aboutSandbox(),
    machines.saved.length > 0 && (await machineInstructions(machines.saved)),
    toolDefinitions(toolSets),
  ].join("\n");
  let warned: string | undefined;
  async function readCompactAt() {
    const asked = await chosen.at();
    const crowded = crowdedContext(contextWindow!, sentWithEveryRequest, asked);
    compactAt = crowded ? undefined : asked;
    if (crowded && crowded.warning !== warned) warn((warned = crowded.warning));
  }
  await readCompactAt();

  async function spentOnFailed({ provider, model, usage }: AssistantMessage, sessionId: string | undefined) {
    const key = `${provider}/${model}`;
    await harness.commit((tx) => recordUsage(tx, root.id, "models", key, usage), BACKGROUND_CONTEXT);
    if (sessionId === usersSession) await compactor.summarized(usage.cost.total);
  }

  const harness: Harness = await Harness.open(
    await openNodeJsonlStorage(session, context),
    {
      models: watchRequests(models, {
        sessionId: () => usersSession,
        longCache,
        summarized: compactor.summarized,
        complete: summaryRequests(models, { chosen: options.summaryModel, warn, spent: spentOnFailed }),
      }),
      registry,
      settings: {
        extensions,
        progress: { partialIntervalMs: 30 },
        get compaction() {
          const policy = compactionFor(contextWindow, compactAt);
          return compactor.isSummarizingIdle() ? { ...policy, backgroundTokens: 0 } : policy;
        },
        steeringMode: "all",
        afterFailedRun: "withdraw",
      },
      env: (agent) => envs.at(agent.cwd),
      onReport: ({ error }) => warn(messageOf(error)),
    },
    context,
  );
  let root: Awaited<ReturnType<Harness["root"]>>;
  const commands = restoreOnExit(() => {
    endCommands(envs.all());
    machines.close();
  });
  async function close() {
    await using steps = new AsyncDisposableStack();
    steps.defer(() => undo.end());
    steps.defer(() => sandbox?.close());
    steps.use(commands);
    steps.defer(() => harness.close(context));
    steps.defer(() => terminals[Symbol.asyncDispose]());
    steps.defer(() => compactor.stop(context).catch(() => {}));
    steps.defer(() => schedules.close());
  }
  try {
    root = await harness.root(context, { agent: { model, cwd } });
    const owner = (await root.agent(context)).cwd;
    if (!followsCwd && owner !== cwd && !(owner && options.isLeftCopy?.(owner))) {
      throw new Error(
        `The session ${session} belongs to ${owner}, not ${cwd}. Start one here with ${COMMAND_NAME} --new.`,
      );
    }
    await root.configure({ model, thinkingLevel, cwd }, context);
    usersSession = await harness.commit(async (tx) => (await tx.doc(ProviderDoc, root.id)).sessionId, context);
    await jobs.follow(context);
    await asking.follow(context);
    const live = await harness.snapshot(LiveDoc, root.id, context);
    if (live?.run === undefined) await jobs.resumeAgents(context);
    return {
      session,
      sessionName: options.sessionName,
      todos,
      harness,
      root,
      jobs,
      schedules,
      terminals,
      undo,
      desk: asking.desk,
      compactor,
      readCompactAt,
      blockedCount: () => sandbox?.blockedCount() ?? 0,
      unrunCount: () => notRun,
      hasUnfinishedRun: live?.run !== undefined,
      [Symbol.asyncDispose]: close,
    };
  } catch (error) {
    await closeAfter(error, close, { clock, warn });
    throw error;
  }
}

export type Agent = Awaited<ReturnType<typeof openAgent>>;
