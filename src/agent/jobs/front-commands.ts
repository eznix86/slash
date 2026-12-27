import type { Context } from "@earendil-works/chord/context";
import type { ToolExecutionApi } from "@earendil-works/pi-durable";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import type { Working } from "~/agent/jobs/command-job.ts";
import type { JobLogs } from "~/agent/jobs/logs.ts";
import { type RunningProcess, startProcess } from "~/agent/jobs/running-process.ts";
import { endedWithUs } from "~/agent/jobs/watched.ts";
import { said } from "~/agent/said.ts";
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

type Call<Result> = {
  command: FrontCommand;
  api: ToolExecutionApi;
  context: Context;
  execute: (api: ToolExecutionApi) => Promise<Result>;
  adopt: Adopt;
};

type Adopted = { process: RunningProcess; handedOver: Promise<void> };

function movedResult(
  job: number,
  { machine }: FrontCommand,
  { text, truncated }: { text: string; truncated: boolean },
) {
  const there = machine === undefined ? "" : ` on ${machine}`;
  const note =
    `The user sent a message, so this command now runs in the background${there} as command ${job}. It may still ` +
    "read or write files. A message comes when it ends: do not wait for it in a loop.";
  const earlier = truncated ? "[Earlier output is left out]\n" : "";
  const shown = text ? `${earlier}${text.trimEnd()}\n\n${note}` : note;
  return { ...said(shown), structuredOutput: { output: text, truncated, exitCode: 0 } };
}

export function frontCommands({ logs, working }: { logs: JobLogs; working: Working }) {
  const inFront = new Set<() => Promise<Outcome>>();
  const adopted = new Map<number, Adopted>();

  async function moveToBackground(
    process: RunningProcess,
    startedAt: number,
    { command, api, context, adopt }: Call<unknown>,
  ) {
    const handedOver = Promise.withResolvers<void>();
    let held: number | undefined;
    const hold = (job: number) => {
      held = job;
      adopted.set(job, { process, handedOver: handedOver.promise });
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
    let asked = Promise.withResolvers<void>();
    let answer: PromiseWithResolvers<Outcome> | undefined;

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
          startedAt = api.now();
          const isHere = call.command.machine === undefined;
          process = startProcess(api.env!, isHere ? endedWithUs(command) : command, options, context);
          inFront.add(ask);
          return process.result;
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
        if (process!.hasEnded()) break;
        const moved = await moveToBackground(process!, startedAt, call);
        reply(moved ? "moved" : "full");
        if (moved) return moved;
      }
      return await finished;
    } finally {
      inFront.delete(ask);
      reply("ended");
    }
  }

  return {
    run,
    async moveAll(unfinishedCalls: number): Promise<Moved> {
      const outcomes = await Promise.all([...inFront].map((ask) => ask()));
      if (outcomes.includes("full")) return "full";
      return outcomes.length === 0 || outcomes.length < unfinishedCalls ? "waits" : "sent";
    },
    async resultOf(job: number, context: Context) {
      const held = adopted.get(job);
      if (!held) return undefined;
      const { process, handedOver } = held;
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
