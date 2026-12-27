import type { Context } from "@earendil-works/chord/context";
import type { ConversationId, ToolExecutionApi, Tx } from "@earendil-works/pi-durable";
import type { agentJob } from "~/agent/jobs/agent-job.ts";
import type { commandJob } from "~/agent/jobs/command-job.ts";
import type { Started } from "~/agent/jobs/front-commands.ts";
import { jobsOf } from "~/agent/jobs/jobs.ts";
import { MOST_COMMANDS, type StartCommand } from "~/agent/jobs/tools.ts";
import { CurrentMachineDoc } from "~/agent/machines/current.ts";
import { ASKED_FOR } from "~/agent/questions/on-machine.ts";
import type { AgentProgress } from "~/console/components/agent-progress.ts";
import { clean } from "~/console/rendering/clean.ts";
import { cut } from "~/console/rendering/cut.ts";
import { flatten } from "~/console/rendering/one-line.ts";
import type { Machine } from "~/machines/store.ts";

const LONGEST_TITLE = 60;

const titled = (text: string) => cut(flatten(clean(text)), LONGEST_TITLE);

export type JobTasks = { command: ReturnType<typeof commandJob>; agent: ReturnType<typeof agentJob> };

export function jobStarts({ command, agent }: JobTasks) {
  async function listCommand(
    { command: line, timeout, isEndless, machine }: StartCommand,
    how: { adopted?: true; hold?: (job: number) => void; startedAt?: number },
    api: ToolExecutionApi,
    context: Context,
  ) {
    const entry = machine === undefined ? undefined : await api.memo<Machine>(ASKED_FOR, context);
    return api.commit(async (tx) => {
      const doc = await jobsOf(tx, api.conversationId);
      const busy = doc.jobs.filter((job) => job.kind === "command" && job.state.kind === "running");
      if (busy.length >= MOST_COMMANDS) return undefined;
      const id = doc.next++;
      how.hold?.(id);
      const task = await tx.createTask(
        command,
        {
          job: id,
          command: line,
          isEndless,
          ...(how.adopted && { adopted: how.adopted }),
          ...(timeout === undefined ? {} : { timeout }),
          ...(machine === undefined ? {} : { machine }),
          ...(entry === undefined ? {} : { entry }),
        },
        { ownership: { kind: "conversation" }, background: true, abandonOnRestart: true },
      );
      const title = titled(machine === undefined ? line : `${machine} · ${line}`);
      const state = { kind: "running" } as const;
      const ran = machine === undefined ? {} : { machine: { name: machine, host: entry?.host ?? "" } };
      const listed = { kind: "command", id, task, title, command: line, isEndless } as const;
      doc.jobs.push({ ...listed, startedAt: how.startedAt ?? api.now(), state, ...ran });
      return id;
    }, context);
  }

  return {
    async startCommand(wanted: StartCommand, api: ToolExecutionApi, context: Context) {
      const id = await listCommand(wanted, {}, api, context);
      if (id === undefined) {
        throw new Error(`${MOST_COMMANDS} commands already run in the background. Stop one first.`);
      }
      return id;
    },

    adoptCommand(
      { startedAt, ...front }: Started,
      hold: (job: number) => void,
      api: ToolExecutionApi,
      context: Context,
    ) {
      return listCommand({ ...front, isEndless: false }, { adopted: true, hold, startedAt }, api, context);
    },

    async startAgent(
      { title, task: text }: { title: string; task: string },
      configureChild: (tx: Tx, child: ConversationId) => Promise<void>,
      api: ToolExecutionApi<never> | ToolExecutionApi<AgentProgress>,
      context: Context,
    ) {
      return api.commit(async (tx) => {
        const doc = await jobsOf(tx, api.conversationId);
        const known = doc.jobs.find((job) => job.kind === "agent" && job.call === api.taskId);
        if (known) return known.id;
        const id = doc.next++;
        const task = await tx.createTask(
          agent,
          { job: id, task: text },
          { ownership: { kind: "conversation" }, background: true },
        );
        const child = await tx.createConversation({ ownership: { kind: "task", taskId: task } });
        await configureChild(tx, child.id);
        const state = { kind: "running" } as const;
        const listed = { kind: "agent", id, task, call: api.taskId, title: titled(title) } as const;
        const there = (await tx.doc(CurrentMachineDoc, child.id)).machine;
        doc.jobs.push({ ...listed, startedAt: api.now(), state, ...(there && { machine: { ...there } }) });
        return id;
      }, context);
    },
  };
}
