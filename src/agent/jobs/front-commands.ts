import type { Context } from "@earendil-works/chord/context";
import type { TaskId, ToolExecutionApi } from "@earendil-works/pi-durable";
import { type ExecutionEnv, ExecutionError } from "@earendil-works/pi-durable/env";
import type { Working } from "~/agent/jobs/command-job.ts";
import { type FrontCalls, stoppedCommand, withEarlier } from "~/agent/jobs/front-calls.ts";
import type { JobLogs } from "~/agent/jobs/logs.ts";
import { type RunningProcess, startProcess } from "~/agent/jobs/running-process.ts";
import { endedWithUs } from "~/agent/jobs/watched.ts";
import { said } from "~/agent/said.ts";
import { sandboxedEnv } from "~/agent/sandbox-env.ts";
import type { Sandbox } from "~/sandbox/sandbox.ts";
import { type Caller, callerOf } from "~/sandbox/types.ts";
import { messageOf } from "~/support/message-of.ts";

export type Moved = "nothingQueued" | "waits" | "full" | "sent";

export type FrontCommand = { command: string; timeout?: number; machine?: string };

export type Started = FrontCommand & { startedAt: number };

export type Adopt = (
  command: Started,
  hold: (job: number) => void,
  api: ToolExecutionApi,
  context: Context,
) => Promise<number | undefined>;

type Outcome = "moved" | "full" | "ended";

type InFront = { ask: () => Promise<Outcome>; stop: () => boolean };

type Call<Result> = {
  command: FrontCommand;
  api: ToolExecutionApi;
  context: Context;
  execute: (api: ToolExecutionApi) => Promise<Result>;
  adopt: Adopt;
};

type Adopted = { process: RunningProcess; handedOver: Promise<void>; caller: Caller };

function movedResult(job: number, { machine }: FrontCommand, output: { text: string; truncated: boolean }) {
  const there = machine === undefined ? "" : ` on ${machine}`;
  const note =
    `The user sent a message, so this command now runs in the background${there} as command ${job}. It may still ` +
    "read or write files. A message comes when it ends: do not wait for it in a loop.";
  const { text, truncated } = output;
  return { ...said(withEarlier(output, note)), structuredOutput: { output: text, truncated, exitCode: 0 } };
}

type FrontOptions = { logs: JobLogs; working: Working; calls: FrontCalls; sandbox?: Sandbox };

export function frontCommands({ logs, working, calls, sandbox }: FrontOptions) {
  const inFront = new Map<TaskId, InFront>();
  const adopted = new Map<number, Adopted>();

  async function moveToBackground(
    process: RunningProcess,
    { startedAt, caller }: { startedAt: number; caller: Caller },
    { command, api, context, adopt }: Call<unknown>,
  ) {
    const handedOver = Promise.withResolvers<void>();
    let held: number | undefined;
    const hold = (job: number) => {
      held = job;
      adopted.set(job, { process, caller, handedOver: handedOver.promise });
    };
    try {
      const job = await adopt({ ...command, startedAt }, hold, api, context).catch((error: unknown) => {
        if (held !== undefined) adopted.delete(held);
        throw error;
      });
      if (job === undefined) return undefined;
      const output = api.retainedOutput();
      process.handOver((text) => logs.append(job, text));
      if (command.machine === undefined) {
        const done = await working(`command:${job}`);
        void process.result.then(done, done);
      }
      return movedResult(job, command, output);
    } catch (error) {
      process.kill();
      throw error;
    } finally {
      handedOver.resolve();
    }
  }

  async function run<Result>(call: Call<Result>) {
    const { api, execute } = call;
    let process: RunningProcess | undefined;
    let startedAt = 0;
    const caller = callerOf(api.taskId);
    let asked = Promise.withResolvers<void>();
    let answer: PromiseWithResolvers<Outcome> | undefined;
    let isStopped = false;
    let isMoving = false;
    let lastWords = "aborted";

    function stop() {
      if (isMoving || !process || process.hasEnded()) return false;
      isStopped = true;
      process.kill();
      return true;
    }
    const entry = { ask, stop };

    function ask() {
      if (!answer) {
        answer = Promise.withResolvers();
        asked.resolve();
      }
      return answer.promise;
    }

    function reply(outcome: Outcome) {
      answer?.resolve(outcome);
      answer = undefined;
      asked = Promise.withResolvers();
    }

    const env: ExecutionEnv = Object.create(api.env!, {
      exec: {
        value: (...[command, options, context]: Parameters<ExecutionEnv["exec"]>) => {
          if (!calls.start(api.taskId)) {
            isStopped = true;
            return Promise.resolve({ ok: false as const, error: new ExecutionError("aborted", "aborted") });
          }
          startedAt = api.now();
          const isHere = call.command.machine === undefined;
          const here = () => sandboxedEnv(sandbox, api.env!, caller, endedWithUs);
          process = startProcess(isHere ? here() : api.env!, command, options, context);
          inFront.set(api.taskId, entry);
          return process.result.then((ran) => {
            if (!ran.ok && ran.error.code === "aborted") lastWords = ran.error.message;
            return ran;
          });
        },
      },
    });
    const finished = execute({ ...api, env });
    const ended = finished.then(
      () => false,
      () => false,
    );

    try {
      while (await Promise.race([asked.promise.then(() => true), ended])) {
        if (process!.hasEnded() || isStopped) break;
        isMoving = true;
        const moved = await moveToBackground(process!, { startedAt, caller }, call).finally(() => (isMoving = false));
        reply(moved ? "moved" : "full");
        if (moved) return moved;
      }
      return await finished;
    } catch (error) {
      if (!isStopped || call.context.abortSignal?.aborted) throw error;
      const { machine } = call.command;
      const doubt = machine === undefined || lastWords === "aborted" ? undefined : lastWords;
      return stoppedCommand({ machine, output: api.retainedOutput(), doubt });
    } finally {
      inFront.delete(api.taskId);
      reply("ended");
    }
  }

  return {
    run,
    async moveAll(unfinishedCalls: number): Promise<Moved> {
      const outcomes = await Promise.all([...inFront.values()].map(({ ask }) => ask()));
      if (outcomes.includes("full")) return "full";
      return outcomes.length === 0 || outcomes.length < unfinishedCalls ? "waits" : "sent";
    },
    stopCall: (task: TaskId) => inFront.get(task)?.stop() === true,
    async resultOf(job: number, context: Context, task?: TaskId) {
      const held = adopted.get(job);
      if (!held) return undefined;
      const { process, handedOver, caller } = held;
      if (task !== undefined) caller.moveTo(task, "a background command");
      context.abortSignal?.addEventListener("abort", process.kill, { once: true });
      if (context.abortSignal?.aborted) process.kill();
      await handedOver;
      try {
        return await process.result;
      } catch (error) {
        return { ok: false as const, error: { code: "unavailable", message: messageOf(error) } };
      } finally {
        adopted.delete(job);
      }
    },
    async stop(job: number) {
      const held = adopted.get(job);
      if (!held) return;
      held.process.kill();
      await held.process.result.catch(() => {});
      adopted.delete(job);
    },
  };
}

export type FrontCommands = ReturnType<typeof frontCommands>;
