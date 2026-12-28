import type { Context } from "@earendil-works/chord/context";
import type { HookApi } from "@earendil-works/pi-durable";
import type { Judge, Judgement, ToJudge } from "~/agent/questions/judge-model.ts";
import type { Finding } from "~/agent/risk/finding.ts";
import { autoTrust, type Trust } from "~/machines/production.ts";
import { type Machine, machineName } from "~/machines/store.ts";

export const ON_PRODUCTION: Finding = { rule: "reachesProduction", says: "works on a production machine" };

export const ASKED_FOR = "slash.machine";

const JUDGED = "slash.judged";

type Judged = { machine: Machine; judgement: Judgement };

export const judgedBefore = (api: HookApi, context: Context) => api.memo<Judged>(JUDGED, context);

async function judgedOnce(judge: Judge, toJudge: ToJudge, api: HookApi, context: Context) {
  const kept = await judgedBefore(api, context);
  if (kept) return kept;
  const judged = { machine: toJudge.machine, judgement: await judge.onMachine(toJudge, api, context) };
  return api.memo<Judged>(JUDGED, judged, context);
}

const described = ({ host, folder, production, auto }: Machine) => {
  const mark = production ? [auto ? "(production, auto)" : "(production)"] : [];
  return [host, ...(folder ? [`in ${folder}`] : []), ...mark].join(" ");
};

export function asNamed(machine: Machine) {
  const name = machineName(machine);
  return name === machine.host ? { machine: name } : { machine: name, host: machine.host };
}

export const changed = (asked: Machine, now: Machine | undefined, during = "the question was open") =>
  `"${machineName(asked)}" was changed while ${during}, so it did not run. It was asked for ` +
  `${described(asked)} and is now ${now ? described(now) : "removed"}. Tell the user, and call the tool again ` +
  "only if that is meant.";

export const whyUnsure = (trust: Extract<Trust, { kind: "unsure" }>) =>
  `This machine may be the same server as ${trust.sameAs}.`;

export type Ruling = { kind: "run" } | { kind: "block"; block: string } | { kind: "ask"; why: string };

type Asking = { judge: Judge; latest: () => Promise<readonly Machine[]>; api: HookApi; context: Context };

export async function ruling(toJudge: ToJudge, { judge, latest, api, context }: Asking): Promise<Ruling> {
  const judged = await judgedOnce(judge, toJudge, api, context);
  const saved = await latest();
  const now = saved.find((one) => machineName(one) === machineName(judged.machine));
  if (!now || !Bun.deepEquals(judged.machine, now)) {
    return { kind: "block", block: changed(judged.machine, now, "the command was judged") };
  }
  const { judgement } = judged;
  if (judgement.kind === "ask") return { kind: "ask", why: judgement.why };
  const trust = await autoTrust(now, saved);
  if (trust.kind === "auto") return { kind: "run" };
  return { kind: "ask", why: trust.kind === "unsure" ? whyUnsure(trust) : "This server now asks each time." };
}
