import type { TaskId } from "@earendil-works/pi-durable";
import { said } from "~/agent/said.ts";

export type Output = { text: string; truncated: boolean };

export function withEarlier({ text, truncated }: Output, note: string) {
  const earlier = truncated ? "[Earlier output is left out]\n" : "";
  return text ? `${earlier}${text.trimEnd()}\n\n${note}` : note;
}

type StoppedCommandOptions = { machine?: string; output?: Output; doubt?: string };

export function stoppedCommand({ machine, output = { text: "", truncated: false }, doubt }: StoppedCommandOptions) {
  const there = machine === undefined ? "" : ` on ${machine}`;
  const parts = [`The user stopped this command${there}.`, doubt, "Do not run it again unless the user asks."];
  return {
    ...said(withEarlier(output, parts.filter(Boolean).join(" "))),
    isError: true,
    details: { stopped: true },
    structuredOutput: { output: output.text, truncated: output.truncated, exitCode: 130 },
  };
}

export function stoppedAgent({ steps = 0, seconds = 0 } = {}) {
  return {
    ...said("The user stopped this subagent. Do not start it again unless the user asks."),
    isError: true,
    details: { kind: "ended" as const, steps, seconds, reason: "stopped by the user", stopped: true },
  };
}

export function frontCalls() {
  const started = new Set<TaskId>();
  const cancelled = new Set<TaskId>();

  return {
    start(task: TaskId) {
      started.add(task);
      return !cancelled.has(task);
    },
    cancel(task: TaskId) {
      if (started.has(task) || cancelled.has(task)) return false;
      cancelled.add(task);
      return true;
    },
    isCancelled: (task: TaskId) => cancelled.has(task),
  };
}

export type FrontCalls = ReturnType<typeof frontCalls>;
