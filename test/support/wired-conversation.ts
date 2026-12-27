import { appendFileSync } from "node:fs";
import { join } from "node:path";
import type { Conversation, ViewWatch } from "~/agent/conversation.ts";
import type { LocalOptions } from "~/agent/local-conversation.ts";
import type { Agent } from "~/agent/open-agent.ts";

const DELAY_MS = 5;

type Direct = (agent: Agent, options: LocalOptions) => Conversation;

type Reply<T> = { kind: "returned"; value?: T } | { kind: "threw"; message: string };

function lane() {
  let tail = Promise.resolve();
  return <T>(sent: T): Promise<T> => {
    const packed = JSON.stringify({ sent });
    tail = tail.then(() => Bun.sleep(DELAY_MS));
    return tail.then(() => (JSON.parse(packed) as { sent: T }).sent);
  };
}

export function overWire(direct: Direct): Direct {
  return (agent, options) => {
    const up = lane();
    const down = lane();
    const inner = direct(agent, { ...options, warn: (message) => void down(message).then(options.warn) });

    async function call<A extends unknown[], R>(name: string, run: (...args: A) => Promise<R>, ...args: A) {
      appendFileSync(join(process.env.SLASH_HOME!, "wired"), `${name}\n`);
      const received = await up(args);
      const reply: Reply<R> = await run(...received).then(
        (value) => ({ kind: "returned", value }),
        (error: Error) => ({ kind: "threw", message: error.message }),
      );
      const answer = await down(reply);
      if (answer.kind === "threw") throw new Error(answer.message);
      return answer.value as R;
    }

    async function watch(of?: number): Promise<ViewWatch> {
      let source: ViewWatch | undefined;
      const first = await call("watch", async () => {
        source = await inner.watch(of);
        return { value: source.value, clock: source.clock, contextWindow: source.contextWindow };
      });
      return {
        ...first,
        start(onChange) {
          void up(null).then(() => source!.start(async (ops) => void (await up(await onChange(await down(ops))))));
        },
        stop: () => call("stop", () => source!.stop()),
      };
    }

    const { session, hasUnfinishedRun } = JSON.parse(JSON.stringify(inner)) as Conversation;
    return {
      session,
      hasUnfinishedRun,
      watch,
      subagents: () => call("subagents", inner.subagents),
      subagentSteps: () => call("subagentSteps", inner.subagentSteps),
      stopSubagent: (id) => call("stopSubagent", inner.stopSubagent, id),
      submit: (message) => call("submit", inner.submit, message),
      settled: (id) => call("settled", inner.settled, id),
      queued: () => call("queued", inner.queued),
      moveCommands: () => call("moveCommands", inner.moveCommands),
      stopFront: () => call("stopFront", inner.stopFront),
      resume: () => call("resume", inner.resume),
      waitUntilIdle: () => call("waitUntilIdle", inner.waitUntilIdle),
      abort: () => call("abort", inner.abort),
      runFailure: () => call("runFailure", inner.runFailure),
      markFigures: () => call("markFigures", inner.markFigures),
      figures: (...args) => call("figures", inner.figures, ...args),
      dropCard: () => call("dropCard", inner.dropCard),
      setThinking: (level) => call("setThinking", inner.setThinking, level),
      lastExchange: () => call("lastExchange", inner.lastExchange),
      status: (...args) => call("status", inner.status, ...args),
      jobOutput: (job) => call("jobOutput", inner.jobOutput, job),
      stopJobs: (...args) => call("stopJobs", inner.stopJobs, ...args),
      startSchedules: () => call("startSchedules", inner.startSchedules),
      pauseSchedules: () => call("pauseSchedules", inner.pauseSchedules),
      removeSchedule: (id) => call("removeSchedule", inner.removeSchedule, id),
      visitTerminal: (job, step) => call("visitTerminal", inner.visitTerminal, job, step),
      questions: (...args) => call("questions", inner.questions, ...args),
      answer: (question, reply) => call("answer", inner.answer, question, reply),
      compact: (request) => call("compact", inner.compact, request),
      stopCompaction: () => call("stopCompaction", inner.stopCompaction),
      compactionSize: (from, to) => call("compactionSize", inner.compactionSize, from, to),
      idleDue: () => call("idleDue", inner.idleDue),
      [Symbol.asyncDispose]: () => call("close", async () => inner[Symbol.asyncDispose]()),
    };
  };
}
