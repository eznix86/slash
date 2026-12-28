import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import { defineDoc, defineSignal, type HookApi, LiveDoc, type TaskId, type Tx } from "@earendil-works/pi-durable";
import { arr, obj, oneOf, opt, str } from "@earendil-works/pi-schema";
import { createChanges } from "~/agent/changes.ts";
import { JobsDoc } from "~/agent/jobs/jobs.ts";
import type { Allowed, AllowedList } from "~/config/allowed.ts";
import { type Asked, isReply, type Question, type Reply } from "~/support/question.ts";
import type { Live } from "~/agent/live.ts";

const ReplySignal = defineSignal({
  name: "slash.reply",
  version: 1,
  schema: obj({
    kind: oneOf(["once", "always", "everywhere", "refused", "chosen", "dismissed", "goOn", "nobody"]),
    reason: opt(str()),
    labels: opt(arr(str())),
    other: opt(str()),
  }),
});

const REPLY_KEY = "reply";

export const REPLY_WAKES = [ReplySignal.key(REPLY_KEY)];

export const replyKey = (again: number) => (again === 0 ? REPLY_KEY : `${REPLY_KEY}.${again}`);

export const wakesOn = (key: string) => [ReplySignal.key(key)];

type ReadsSignals = Pick<HookApi, "readSignal">;

export async function replyTo(api: ReadsSignals, context: Context, key = REPLY_KEY): Promise<Reply | undefined> {
  const state = await api.readSignal(ReplySignal, key, context);
  return state?.kind === "value" && isReply(state.value) ? state.value : undefined;
}

type Entry = { task: TaskId; asked: Asked; onAlways: string[]; onEverywhere?: Allowed[]; wakes?: string };

type Grants = { onAlways?: string[]; onEverywhere?: Allowed[]; wakes?: string };

type Desk = {
  pending: Entry[];
  granted: string[];
  made: string[];
  since: number;
  allowed: number;
  stopped?: { spent: number; limit: number };
  judged?: Record<string, Verdict>;
};

export type Verdict = { kind: "safe" } | { kind: "ask"; why: string; name?: string };

const DeskDoc = defineDoc<Desk>({
  kind: "slash.desk",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ pending: [], granted: [], made: [], since: 0, allowed: 1 }),
  checkpointWhen: () => true,
});

export type Spending =
  { kind: "under" } | { kind: "over"; spent: number; next: number } | { kind: "stopped"; spent: number; limit: number };

export function createDesk({ harness, root }: Live, allowed?: AllowedList) {
  const changes = createChanges();
  let hasSaidDamaged = false;
  const listening = new Map<number, (reply: Reply) => void>();
  const deskOf = (tx: Tx) => tx.doc(DeskDoc, root().id);
  const read = async (context: Context) => (await harness().snapshot(DeskDoc, root().id, context)) ?? undefined;
  const update = <T>(change: (desk: Awaited<ReturnType<typeof deskOf>>, tx: Tx) => T, context: Context) =>
    harness().commit(async (tx) => change(await deskOf(tx), tx), context);

  async function isLive(tx: Tx, task: TaskId) {
    const record = await tx.task(task);
    return record !== undefined && !record.abortRequested && record.state.status !== "terminal";
  }

  async function live(context: Context): Promise<Question[]> {
    const entries = (await read(context))?.pending ?? [];
    if (entries.length === 0) return [];
    const alive = await harness().commit(
      async (tx) => Promise.all(entries.map(({ task }) => isLive(tx, task))),
      context,
    );
    const questions = entries.flatMap(({ task, asked }, at) => (alive[at] ? [{ ...asked, id: task } as Question] : []));
    const firstCost = questions.findIndex((question) => question.kind === "cost");
    return questions.filter((question, at) => question.kind !== "cost" || at === firstCost);
  }

  async function spent(context: Context) {
    const { models, tools } = await harness().usage(context);
    return [...Object.values(models), ...Object.values(tools)].reduce((total, usage) => total + usage.cost.total, 0);
  }

  async function waitsOnCost(tx: Tx) {
    const costs = (await deskOf(tx)).pending.filter((entry) => entry.asked.kind === "cost");
    const live = await Promise.all(costs.map(({ task }) => isLive(tx, task)));
    return live.includes(true);
  }

  async function answerStarts(tx: Tx, total: number) {
    if ((await tx.doc(LiveDoc, root().id)).run !== undefined || (await waitsOnCost(tx))) return;
    const desk = await deskOf(tx);
    desk.since = total;
    desk.allowed = 1;
    desk.pending = desk.pending.filter((entry) => entry.asked.kind !== "cost");
    delete desk.stopped;
  }

  async function record(id: number, reply: Reply, context: Context) {
    await harness().commit(async (tx) => {
      const entry = (await deskOf(tx)).pending.find((one) => one.task === id);
      if (!entry) return;
      const { asked } = entry;
      if (asked.kind !== "cost" && !listening.has(id))
        await tx.signal(entry.task, ReplySignal, entry.wakes ?? REPLY_KEY, { ...reply });
      const desk = await deskOf(tx);
      if (asked.kind === "cost") {
        if (reply.kind !== "goOn") return;
        desk.allowed = asked.next / asked.limit;
        desk.pending = desk.pending.filter((one) => one.asked.kind !== "cost");
        return;
      }
      if (reply.kind === "always" || reply.kind === "everywhere") {
        desk.granted.push(...entry.onAlways.filter((key) => !desk.granted.includes(key)));
      }
      desk.pending = desk.pending.filter((one) => one.task !== id);
    }, context);
    listening.get(id)?.(reply);
  }

  async function ask(
    task: TaskId,
    asked: Asked,
    context: Context,
    { onAlways = [], onEverywhere, wakes }: Grants = {},
  ) {
    await harness().commit(async (tx) => {
      const desk = await deskOf(tx);
      const kept = await Promise.all(desk.pending.map((entry) => isLive(tx, entry.task)));
      const next = { task, asked, onAlways, ...(onEverywhere ? { onEverywhere } : {}), ...(wakes ? { wakes } : {}) };
      const isThere = desk.pending.some((entry) => Bun.deepEquals(JSON.parse(JSON.stringify(entry)), next));
      if (isThere && !kept.includes(false)) return;
      desk.pending = desk.pending.filter((entry, at) => kept[at] && entry.task !== task);
      desk.pending.push(next);
    }, context);
  }

  async function consult(task: TaskId, asked: Asked, context: Context, grants: Grants, ended: AbortSignal) {
    const { promise, resolve } = Promise.withResolvers<Reply>();
    const withdraw = () => resolve({ kind: "dismissed" });
    const signal = context.abortSignal ? AbortSignal.any([ended, context.abortSignal]) : ended;
    listening.set(task, resolve);
    signal.addEventListener("abort", withdraw, { once: true });
    try {
      if (signal.aborted) return { kind: "dismissed" } as const;
      await ask(task, asked, BACKGROUND_CONTEXT, grants);
      return await promise;
    } finally {
      listening.delete(task);
      signal.removeEventListener("abort", withdraw);
      await update((desk) => void (desk.pending = desk.pending.filter((one) => one.task !== task)), BACKGROUND_CONTEXT);
    }
  }

  async function covered(context: Context) {
    const { pending = [], granted = [] } = (await read(context)) ?? {};
    return pending.filter(({ onAlways }) => onAlways.length > 0 && onAlways.every((key) => granted.includes(key)));
  }

  async function keep(id: number, context: Context) {
    const entry = (await read(context))?.pending.find((one) => one.task === id);
    if (entry?.onEverywhere) await allowed?.add(entry.onEverywhere);
  }

  async function answer(id: number, reply: Reply, context: Context) {
    if (reply.kind === "everywhere") await keep(id, context);
    await record(id, reply, context);
    if (reply.kind === "always" || reply.kind === "everywhere") {
      for (const { task } of await covered(context)) await record(task, { kind: "once" }, context);
    }
    harness().resume();
  }

  return {
    nextChange: changes.next,
    spent,
    answerStarts,
    answer,
    async newAnswer(context: Context) {
      const total = await spent(context);
      await harness().commit((tx) => answerStarts(tx, total), context);
    },
    ask,
    consult,
    granted: async (context: Context) => (await read(context))?.granted ?? [],
    async everywhere() {
      const { entries, damaged } = allowed ? await allowed.load() : { entries: [], damaged: undefined };
      return { keys: entries.map(({ key }) => key), damaged, keeps: allowed !== undefined && damaged === undefined };
    },
    sayOnce(damaged: string) {
      const isSaid = hasSaidDamaged;
      hasSaidDamaged = true;
      return isSaid ? undefined : `The file ${damaged} is damaged, so nothing in it counts: fix it or delete it.`;
    },
    judged: async (key: string, context: Context) => (await read(context))?.judged?.[key],
    async noteJudged(key: string, verdict: Verdict, context: Context) {
      await update((desk) => void (desk.judged = { ...desk.judged, [key]: verdict }), context);
    },
    made: async (context: Context) => (await read(context))?.made ?? [],
    async noteMade(paths: string[], context: Context) {
      const known = (await read(context))?.made ?? [];
      const added = paths.filter((path) => !known.includes(path));
      if (added.length > 0) await update((desk) => void desk.made.push(...added), context);
    },
    async spending(limit: number, context: Context): Promise<Spending> {
      const total = await spent(context);
      const desk = await read(context);
      if (desk?.stopped) return { kind: "stopped", ...desk.stopped };
      const since = desk?.since ?? 0;
      const amount = total - since;
      let next = limit * (desk?.allowed ?? 1);
      if (amount <= next) return { kind: "under" };
      while (next < amount) next *= 2;
      return { kind: "over", spent: amount, next: next === amount ? next * 2 : next };
    },
    async stopForGood(stopped: { spent: number; limit: number }, context: Context) {
      if (!(await read(context))?.stopped) await update((desk) => void (desk.stopped = stopped), context);
    },
    stopped: async (context: Context) => (await read(context))?.stopped,
    async exempt(dollars: number) {
      await update((desk) => void (desk.since += dollars), BACKGROUND_CONTEXT);
    },
    async dismissAll(context: Context) {
      for (const { task, asked } of (await read(context))?.pending ?? []) {
        if (asked.kind !== "cost") await answer(task, { kind: "nobody" }, context);
      }
      await update((desk) => void (desk.pending = []), context);
    },
    pending: (after: string | undefined, context: Context) => changes.after(after, () => live(context)),
    async follow(context: Context) {
      await harness().commit(async (tx) => void (await deskOf(tx)), context);
      const watched = { advance: changes.changed, end: changes.close };
      await harness().observeDoc(DeskDoc, root().id, watched, context);
      await harness().observeDoc(LiveDoc, root().id, watched, context);
      await harness().observeDoc(JobsDoc, root().id, watched, context);
    },
  };
}

export type QuestionDesk = ReturnType<typeof createDesk>;
