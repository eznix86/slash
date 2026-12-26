import { defineTask } from "@earendil-works/pi-durable";
import { abortJob, endThenGather, tell, type TellPhase } from "~/agent/jobs/job-phases.ts";
import { existsSync } from "node:fs";
import type { Ending } from "~/agent/jobs/jobs.ts";
import type { JobLogs } from "~/agent/jobs/logs.ts";
import type { Machines } from "~/agent/machines/open-machines.ts";
import { STRAYS } from "~/machines/scripts.ts";
import type { Machine } from "~/machines/store.ts";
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

type Input = { job: number; command: string; timeout?: number; isEndless?: boolean; machine?: string; entry?: Machine };

export type Working = (key: string) => Promise<() => void>;

type Phase = { phase: "run" } | TellPhase;

export function commandJob(logs: JobLogs, { machines, working }: { machines: Machines; working: Working }) {
  return defineTask<Input, Phase, null>({
    name: "slash.command",
    version: 1,
    initial: () => ({ phase: "run" }),
    phases: {
      run: async (task, runtime, context) => {
        const { job, command, timeout, isEndless, machine, entry } = task.input;
        const leftovers = logs.leftoversMark(job);
        const options = {
          ...(timeout === undefined ? {} : { timeout }),
          onOutput: (text: string) => logs.append(job, text),
        };
        const here = async () => {
          const env = await runtime.env(context);
          if (!env) throw new Error("No environment to run the command in");
          return env.exec(["/bin/bash", "-c", SUPERVISED, "bash", command, leftovers], options, context);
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
        context.abortSignal?.throwIfAborted();
        const how: Ending = result.ok
          ? {
              kind: "exited",
              code: result.value.exitCode,
              leftProcesses: existsSync(leftovers) || ("leftProcesses" in result.value && !!result.value.leftProcesses),
            }
          : result.error.code === "timeout"
            ? { kind: "timedOut" }
            : { kind: "failed", reason: result.error.message };
        await endThenGather(job, how, runtime, context);
      },
      tell: (_task, runtime, context) => tell(logs, runtime, context),
    },
    abort: (task, runtime, context) => abortJob(task.input.job, logs, runtime, context),
  });
}
