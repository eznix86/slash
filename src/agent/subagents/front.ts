import type { TaskId } from "@earendil-works/pi-durable";
import type { FrontCalls } from "~/agent/jobs/front-calls.ts";

export function frontSubagents(calls: FrontCalls) {
  const inFront = new Map<TaskId, AbortController>();

  return {
    enter(task: TaskId) {
      const stopped = new AbortController();
      if (!calls.start(task)) stopped.abort();
      inFront.set(task, stopped);
      return { signal: stopped.signal, [Symbol.dispose]: () => void inFront.delete(task) };
    },
    stop(task: TaskId) {
      const running = inFront.get(task);
      if (!running || running.signal.aborted) return false;
      running.abort();
      return true;
    },
  };
}

export type FrontSubagents = ReturnType<typeof frontSubagents>;
