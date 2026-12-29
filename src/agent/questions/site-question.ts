import type { Context } from "@earendil-works/chord/context";
import type { HookApi } from "@earendil-works/pi-durable";
import { type QuestionDesk, replyTo, wakesOn } from "~/agent/questions/desk.ts";
import { sandboxAsked } from "~/agent/questions/sandbox.ts";
import type { Install } from "~/inspect/install.ts";
import { isYes } from "~/sandbox/types.ts";

export type Wanted = { host: string; reason: string };

type Answer = { host: string; isAllowed: boolean };

type Api = Pick<HookApi, "memo" | "readSignal" | "taskId">;

const answerName = (at: number) => `slash.site.${at}`;
const askedName = (at: number) => `slash.site.asked.${at}`;
const signalKey = (at: number) => `site.${at}`;

async function answersOf(api: Pick<HookApi, "memo">, context: Context) {
  const answers: Answer[] = [];
  for (;;) {
    const next = await api.memo<Answer>(answerName(answers.length), context);
    if (!next) return answers;
    answers.push(next);
  }
}

export async function allowedSites(api: Pick<HookApi, "memo">, context: Context) {
  return (await answersOf(api, context)).filter(({ isAllowed }) => isAllowed).map(({ host }) => host);
}

export async function answeredSite(api: Api, context: Context) {
  const at = (await answersOf(api, context)).length;
  const host = await api.memo<string>(askedName(at), context);
  if (host === undefined) return undefined;
  const reply = await replyTo(api, context, signalKey(at));
  if (!reply) return undefined;
  await api.memo<Answer>(answerName(at), { host, isAllowed: isYes(reply) }, context);
  return { host, reply };
}

type Asking = Wanted & { desk: QuestionDesk; by: string | undefined };

export async function askSite(api: Api, context: Context, { desk, by, host, reason }: Asking) {
  const at = (await answersOf(api, context)).length;
  await api.memo(askedName(at), host, context);
  const { asked, grants } = await sandboxAsked(desk, { kind: "site", value: host }, { reasons: [reason], by });
  await desk.ask(api.taskId, asked, context, { ...grants, wakes: signalKey(at) });
  return { sleep: { signals: wakesOn(signalKey(at)) } };
}

const READING: Record<Extract<Install, { kind: "npm" }>["action"], string> = {
  add: "install",
  install: "install",
  locked: "install",
  run: "run",
  update: "update",
};

export function reasonFor(installs: Install[]) {
  const packages = installs.flatMap((one) => (one.kind === "npm" ? [one] : []));
  const [first] = packages;
  if (!first) return "To read the script before it runs.";
  const names = packages.flatMap((one) => one.specs).join(", ") || "the packages of this project";
  return `To read and ${READING[first.action]} ${names}.`;
}
