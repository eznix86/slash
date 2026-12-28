import type { Context } from "@earendil-works/chord/context";
import { defineTask, type ToolExecutionApi } from "@earendil-works/pi-durable";
import { abortJob, endThenGather, tell, type TellPhase } from "~/agent/jobs/job-phases.ts";
import { existsSync } from "node:fs";
import type { FrontCommands, Started } from "~/agent/jobs/front-commands.ts";
import { type Ending, jobsOf, titled } from "~/agent/jobs/jobs.ts";
import { MOST_COMMANDS, type StartCommand } from "~/agent/jobs/tools.ts";
import type { Handed, Inspections } from "~/agent/questions/inspections.ts";
import { ASKED_FOR } from "~/agent/questions/on-machine.ts";
import type { JobLogs } from "~/agent/jobs/logs.ts";
import type { Machines } from "~/agent/machines/open-machines.ts";
import { STRAYS } from "~/machines/scripts.ts";
import type { Machine } from "~/machines/store.ts";
import { sandboxedEnv } from "~/agent/sandbox-env.ts";
import type { Sandbox } from "~/sandbox/sandbox.ts";
import { callerOf } from "~/sandbox/types.ts";
import { RUNS } from "~/support/shell-processes.ts";
import { messageOf } from "~/support/message-of.ts";

const SUPERVISED = [
  RUNS,
  '( while runs "$PPID" 2>/dev/null; do sleep 0.5; done; kill -KILL 0 ) </dev/null >/dev/null 2>&1 &',
  "watcher=$!",
  '/bin/bash -c "$1"',
  "code=$?",
  STRAYS,
  "found=$(strays)",
  'if [ -n "$found" ]; then',
  '  : > "$2"',
  "  kill -TERM $found 2>/dev/null",
  '  for _ in {1..20}; do [ -z "$(strays)" ] && break; sleep 0.05; done',
  "  kill -KILL $(strays) 2>/dev/null",
  "fi",
  'kill "$watcher" 2>/dev/null',
  "exit $code",
].join("\n");

type Input = {
  job: number;
  command: string;
  timeout?: number;
  isEndless?: boolean;
  machine?: string;
  entry?: Machine;
  adopted?: true;
  inspected?: Handed;
};

export type Working = (key: string) => Promise<() => void>;

type Phase = { phase: "run" } | TellPhase;

type Options = {
  machines: Machines;
  working: Working;
  front: FrontCommands;
  sandbox: Sandbox | undefined;
  inspections: Inspections;
};

type Result =
  | { ok: true; value: { exitCode: number; leftProcesses?: boolean; spillPath?: string } }
  | { ok: false; error: { code: string; message: string; spillPath?: string } };

function endingOf(result: Result, leftovers?: string): Ending {
  const { spillPath } = result.ok ? result.value : result.error;
  const spilled = spillPath === undefined ? {} : { fullOutput: spillPath };
  if (!result.ok) {
    return result.error.code === "timeout"
      ? { kind: "timedOut", ...spilled }
      : { kind: "failed", reason: result.error.message, ...spilled };
  }
  const { exitCode, leftProcesses } = result.value;
  const isMarked = leftovers !== undefined && existsSync(leftovers);
  return { kind: "exited", code: exitCode, leftProcesses: isMarked || !!leftProcesses, ...spilled };
}

export function commandJob(logs: JobLogs, { machines, working, front, sandbox, inspections }: Options) {
  return defineTask<Input, Phase, null>({
    name: "slash.command",
    version: 1,
    initial: () => ({ phase: "run" }),
    phases: {
      run: async (task, runtime, context) => {
        const { job, command, timeout, isEndless, machine, entry, adopted, inspected } = task.input;
        const started = async () => {
          const leftovers = logs.leftoversMark(job);
          const options = {
            ...(timeout === undefined ? {} : { timeout }),
            onOutput: (text: string) => logs.append(job, text),
          };
          const here = async () => {
            const env = await runtime.env(context);
            if (!env) throw new Error("No environment to run the command in");
            const caller = callerOf(task.id, "a background command");
            const supervised = (line: string) => ["/bin/bash", "-c", SUPERVISED, "bash", line, leftovers];
            return sandboxedEnv(sandbox, env, caller, supervised).exec(command, options, context);
          };
          const there = async (name: string) => {
            try {
              const env = await machines.env(name, context, { endsLeftovers: true, expected: entry });
              return await env.exec(command, options, context);
            } catch (error) {
              return { ok: false as const, error: { code: "unavailable", message: messageOf(error) } };
            }
          };
          const isPartOfRun = !isEndless && machine === undefined;
          const done = isPartOfRun ? await working(`command:${job}`) : undefined;
          const result = await (machine === undefined ? here() : there(machine)).finally(() => done?.());
          return endingOf(result, leftovers);
        };
        const taken = async () => {
          const result = await front.resultOf(job, context, task.id);
          return result ? endingOf(result) : ({ kind: "interrupted" } as const);
        };
        const how = await (adopted ? taken() : started());
        context.abortSignal?.throwIfAborted();
        const hasRun = inspected && how.kind !== "interrupted";
        const found = hasRun ? await inspections.ended(inspected, runtime, context) : undefined;
        await endThenGather(job, found === undefined ? how : { ...how, found }, runtime, context);
      },
      tell: (_task, runtime, context) => tell(logs, runtime, context),
    },
    abort: async (task, runtime, context) => {
      await front.stop(task.input.job);
      await abortJob(task.input.job, logs, runtime, context);
    },
  });
}

export function commandStarts(command: ReturnType<typeof commandJob>, inspections: Inspections) {
  async function listCommand(
    { command: line, timeout, isEndless, machine }: StartCommand,
    how: { adopted?: true; hold?: (job: number) => void; startedAt?: number },
    api: ToolExecutionApi,
    context: Context,
  ) {
    const entry = machine === undefined ? undefined : await api.memo<Machine>(ASKED_FOR, context);
    const inspected = machine === undefined ? await inspections.handOver(api, context) : undefined;
    const listed = await api.commit(async (tx) => {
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
          ...(inspected && { inspected }),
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
    if (listed !== undefined && inspected) await inspections.markHanded(api, context);
    return listed;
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
  };
}
