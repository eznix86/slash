import type { Op } from "@earendil-works/chord/delta";
import { type Call, type CallName, CALLS, readCard } from "~/agent/conversation-calls.ts";
import type { Conversation, RunClock, ViewWatch } from "~/agent/conversation.ts";
import { isRecord } from "~/support/guards.ts";

export type Link = {
  call: (call: Call) => Promise<unknown>;
  watch: (watch: number, update: (body: unknown) => void, of?: number) => Promise<unknown>;
  unwatch: (watch: number) => Promise<unknown>;
};

export type RemoteOptions = {
  session: string;
  link: Link;
  close: () => Promise<void>;
};

type Opening = Pick<ViewWatch, "value" | "clock" | "contextWindow">;

export function remoteConversation({ session, link, close }: RemoteOptions): Conversation {
  let watches = 0;

  async function watch(of?: number): Promise<ViewWatch> {
    const id = ++watches;
    const opening = Promise.withResolvers<Opening>();
    const started = Promise.withResolvers<(ops: readonly Op[]) => Promise<void>>();
    let delivered: Promise<unknown> = Promise.resolve();
    let isOpen = false;
    const receive = (body: unknown) => {
      if (isOpen) {
        const ops = readOps(body);
        delivered = delivered.then(async () => (await started.promise)(ops));
        return;
      }
      isOpen = true;
      opening.resolve(readOpening(body));
    };
    const watching = link.watch(id, receive, of);
    watching.catch(opening.reject);
    return {
      ...(await opening.promise),
      start: started.resolve,
      async stop() {
        await link.unwatch(id);
        await watching;
        started.resolve(async () => {});
        await delivered;
      },
    };
  }

  const calls = Object.fromEntries(
    (Object.keys(CALLS) as CallName[]).map((name) => [
      name,
      async (...args: unknown[]) => {
        const answer = await link.call({ name, args });
        if (!CALLS[name].gives(answer)) throw new Error("The answer could not be read");
        return answer ?? undefined;
      },
    ]),
  ) as Pick<Conversation, CallName>;

  const figures = async () => readCard(await calls.figures());

  return { ...calls, figures, session, hasUnfinishedRun: false, watch, [Symbol.asyncDispose]: close };
}

function readOpening(body: unknown): Opening {
  const { value, clock, contextWindow } = isRecord(body) ? body : {};
  if (!isRecord(value) || !Array.isArray(value.entries) || !isRecord(value.docs) || !isClock(clock)) {
    throw new Error("The view could not be read");
  }
  return {
    value: value as unknown as ViewWatch["value"],
    clock,
    contextWindow: typeof contextWindow === "number" ? contextWindow : undefined,
  };
}

function isClock(value: unknown): value is RunClock {
  return isRecord(value) && typeof value.startedAt === "number" && isRecord(value.tokensBefore);
}

function readOps(body: unknown) {
  if (!isRecord(body) || !Array.isArray(body.ops)) throw new Error("The view could not be read");
  return body.ops as Op[];
}
