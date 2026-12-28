import type { Context } from "@earendil-works/chord/context";
import { defineExtension, type TaskId } from "@earendil-works/pi-durable";
import { agentJob, type AgentSlots, agentStarts, childOf } from "~/agent/jobs/agent-job.ts";
import { commandJob, commandStarts, type Working } from "~/agent/jobs/command-job.ts";
import { conversationStatus } from "~/agent/jobs/conversation-status.ts";
import { frontCalls } from "~/agent/jobs/front-calls.ts";
import { frontCommands } from "~/agent/jobs/front-commands.ts";
import { frontStopper, stoppedBeforeStart } from "~/agent/jobs/front-stop.ts";
import { jobEndings } from "~/agent/jobs/job-endings.ts";
import { isPending, type Job, JobsDoc, jobsOf } from "~/agent/jobs/jobs.ts";
import { jobLogs } from "~/agent/jobs/logs.ts";
import { ageOf, outcomeOf, tellEndings } from "~/agent/jobs/notices.ts";
import type { JobInfo } from "~/agent/jobs/status.ts";
import type { Schedules } from "~/agent/schedules/schedules.ts";
import type { Machines } from "~/agent/machines/open-machines.ts";
import { backgroundBash, backgroundTool } from "~/agent/jobs/tools.ts";
import { countSteps } from "~/agent/subagents/progress.ts";
import { frontSubagents } from "~/agent/subagents/front.ts";
import { createSlots } from "~/agent/subagents/slots.ts";
import type { Inspections } from "~/agent/questions/inspections.ts";
import { counted } from "~/support/counted.ts";
import type { Live } from "~/agent/live.ts";
import type { Sandbox } from "~/sandbox/sandbox.ts";

const MOST_AGENTS = 3;
const TAIL_OF_A_READ = { lines: 200, characters: 16_000 };

export type ConversationJobsOptions = Live & {
  session: string;
  schedules: Pick<Schedules, "status" | "observe">;
  beside: () => JobInfo[];
  machines: Machines;
  working: Working;
  sandbox: Sandbox | undefined;
  inspections: Inspections;
};

export function createConversationJobs({
  session,
  harness,
  root,
  schedules,
  beside,
  machines,
  working,
  sandbox,
  inspections,
}: ConversationJobsOptions) {
  const logs = jobLogs(session);

  const takeSlot: AgentSlots = createSlots<TaskId>(MOST_AGENTS, async (context) => {
    const holders = (await harness().snapshot(JobsDoc, root().id, context))?.slots ?? [];
    return harness().commit(async (tx) => {
      const live = await Promise.all(holders.map(async (id) => (await tx.task(id))?.state.status));
      const kept = holders.filter((_, at) => live[at] !== undefined && live[at] !== "terminal");
      (await jobsOf(tx, root().id)).slots = kept;
      return kept;
    }, context);
  });

  const calls = frontCalls();
  const front = frontCommands({ logs, working, calls, sandbox });
  const agents = frontSubagents(calls);
  const command = commandJob(logs, { machines, working, front, sandbox, inspections });
  const agent = agentJob(logs, takeSlot);

  const allJobs = async (context: Context) => (await harness().snapshot(JobsDoc, root().id, context))?.jobs ?? [];

  async function jobNumbered(id: number, context: Context) {
    const job = (await allJobs(context)).find((one) => one.id === id);
    if (!job) throw new Error(`No background job ${id}`);
    return job;
  }

  const { startCommand, adoptCommand } = commandStarts(command, inspections);
  const startAgent = agentStarts(agent);
  const endings = jobEndings({ harness, root, logs, allJobs });
  const { stop } = endings;
  const status = conversationStatus({
    harness,
    root,
    schedules,
    beside,
    allJobs,
    isInterrupted: endings.isInterrupted,
  });

  function stateText(job: Job) {
    const state = job.state.kind === "running" ? "running" : outcomeOf(job.state.how);
    return `${job.id} · ${job.kind} · ${state} · ${ageOf(job)} · ${job.title}`;
  }

  async function output(id: number, context: Context) {
    const job = await jobNumbered(id, context);
    if (job.kind === "command") return logs.tail(id, TAIL_OF_A_READ) || "No output yet";
    if (job.state.kind === "ended" && job.state.how.kind === "reported") return job.state.how.report;
    const child = await harness().commit((tx) => childOf(tx, job.task), context);
    const conversation = child === undefined ? undefined : await harness().conversation(child, context);
    const steps = conversation ? await countSteps(conversation, context) : 0;
    return `${counted(steps, "step")} so far, no report yet`;
  }

  const tool = backgroundTool({
    async list(context) {
      const all = await allJobs(context);
      return all.length === 0 ? "Nothing was started in the background" : all.map(stateText).join("\n");
    },
    async read(id, context) {
      const job = await jobNumbered(id, context);
      return { title: job.title, text: `${stateText(job)}\n${await output(id, context)}` };
    },
    async stop(id, context) {
      const job = await jobNumbered(id, context);
      const [stopped] = await stop("agent", (one) => one.id === id, context);
      return { title: job.title, text: stopped ? `Stopped ${job.title}` : `${job.title} had already ended` };
    },
  });

  return {
    changed: status.changed,
    takeSlot,
    startAgent,
    moveForeground: front.moveAll,
    frontAgents: agents,
    stopForeground: frontStopper({ harness, root, calls, commands: front, agents }),
    extensions: [
      defineExtension({ name: "background", tasks: [command, agent], tools: [tool] }),
      defineExtension({ name: "stopped-calls", hooks: [stoppedBeforeStart(calls)] }),
      defineExtension({
        name: "background-bash",
        wraps: [backgroundBash({ start: startCommand, adopt: adoptCommand, front })],
      }),
    ],
    output,
    stop,
    async tellDropped(context: Context) {
      await harness().commit((tx) => tellEndings(tx, root(), logs, { only: "dropped" }), context);
    },
    async resumeAgents(context: Context) {
      if ((await allJobs(context)).some((job) => job.kind === "agent" && isPending(job))) harness().resume();
    },
    tellInterrupted: endings.tellInterrupted,
    async follow(context: Context) {
      await harness().commit(async (tx) => void (await jobsOf(tx, root().id)), context);
      await status.observe(() => void endings.watchTasks(context).catch(() => {}), context);
      await endings.noteInterrupted(context);
      await endings.watchTasks(context);
    },
    status: status.status,
  };
}

export type ConversationJobs = ReturnType<typeof createConversationJobs>;
