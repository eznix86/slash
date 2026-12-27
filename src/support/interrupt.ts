import { messageOf } from "~/support/message-of.ts";

export class Interrupted extends Error {}

export class Departed extends Error {}

export function describeFailure(error: unknown) {
  if (error instanceof Interrupted) return "Interrupted";
  return messageOf(error);
}

let undelivered: Promise<void> | undefined;

export function pressCtrlC(pid: number) {
  const { promise, resolve } = Promise.withResolvers<void>();
  undelivered = promise;
  process.prependOnceListener("SIGINT", () => {
    if (undelivered === promise) undelivered = undefined;
    resolve();
  });
  process.kill(pid, "SIGINT");
}

let runs = 0;

export function interruptRun() {
  if (runs > 0) pressCtrlC(process.pid);
}

export function abortOnCtrlC(abort: () => Promise<unknown>) {
  let aborting: Promise<unknown> | undefined;
  const onSignal = () => {
    aborting = abort();
    aborting.catch(() => {});
  };
  process.once("SIGINT", onSignal);
  runs++;
  async function abortIfRequested() {
    if (!aborting) return false;
    await abort();
    return true;
  }
  return {
    abortIfRequested,
    async onlyEnds(wait: Promise<void>) {
      const wasAborting = aborting;
      await wait;
      if (wasAborting || !aborting) return;
      await aborting;
      aborting = undefined;
      process.once("SIGINT", onSignal);
    },
    async throwIfRequested() {
      if (await abortIfRequested()) throw new Interrupted();
    },
    async [Symbol.asyncDispose]() {
      runs--;
      while (undelivered) await undelivered;
      process.removeListener("SIGINT", onSignal);
      await aborting?.catch(() => {});
    },
  };
}

export type Interrupt = ReturnType<typeof abortOnCtrlC>;
