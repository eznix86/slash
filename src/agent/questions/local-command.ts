import type { Context } from "@earendil-works/chord/context";
import type { HookApi } from "@earendil-works/pi-durable";
import { commandFacts } from "~/agent/questions/command-facts.ts";
import type { QuestionDesk, Verdict } from "~/agent/questions/desk.ts";
import type { Held } from "~/agent/questions/inspections.ts";
import type { Judge } from "~/agent/questions/judge-model.ts";
import { isPlainRead } from "~/agent/questions/plain-read.ts";
import { boundText } from "~/agent/questions/project-text.ts";
import type { Finding, Judged, Place } from "~/agent/risk/finding.ts";
import { type Grant, grantFor } from "~/agent/risk/grant.ts";
import { readInvocations } from "~/agent/risk/invocations.ts";
import { judgeCommand } from "~/agent/risk/judge.ts";
import { underHome } from "~/config/home.ts";

export function commandGrant(command: string, cwd: string): Grant | undefined {
  try {
    return lineGrant(command.trim(), cwd);
  } catch {
    return undefined;
  }
}

function lineGrant(line: string, cwd: string): Grant | undefined {
  const { invocations, unreadable } = readInvocations(line, cwd);
  const isKnown = invocations.every((invocation) => grantFor("judged", invocation, cwd));
  if (unreadable !== undefined || invocations.length === 0 || !isKnown) return undefined;
  const bound = boundText(invocations);
  if (bound === undefined) return undefined;
  return {
    key: JSON.stringify(["command", line, cwd, bound]),
    everywhere: JSON.stringify(["command", line, bound]),
    covers: line.replaceAll("\n", "↵"),
  };
}

const overWholeLine = (finding: Finding, grant: Grant | undefined): Finding => {
  if (!finding.grant?.everywhere) return finding;
  const { grant: _oneProgram, ...without } = finding;
  return grant ? { ...without, grant } : without;
};

export type Looking = {
  desk: QuestionDesk;
  judge: Judge;
  isAllowed: (finding: Finding) => Promise<boolean>;
  isAnswered: boolean;
  api: HookApi;
  context: Context;
  inspected?: Held;
};

async function verdictOn(command: string, place: Place, { desk, judge, api, context }: Looking) {
  const state = { folder: underHome(place.cwd), command, facts: await commandFacts(command, place) };
  const bound = boundText(readInvocations(command, place.cwd).invocations);
  const by = await judge.judgingBy(context);
  const key = String(Bun.hash(JSON.stringify([state, bound, by])));
  const known = bound === undefined || by === undefined ? undefined : await desk.judged(key, context);
  if (known) return known;
  const judgement = await judge.onThisComputer(state, api, context);
  if (judgement.kind === "failed") return { kind: "ask", why: judgement.why } satisfies Verdict;
  await desk.noteJudged(key, judgement, context);
  return judgement;
}

async function isAllAllowed(findings: Finding[], { isAllowed }: Looking) {
  const allowed = await Promise.all(findings.map(isAllowed));
  return allowed.every(Boolean);
}

async function isSettled(command: string, place: Place, found: Finding[], looking: Looking) {
  if (found.length === 0 && isPlainRead(command)) return true;
  const grant = commandGrant(command, place.cwd);
  if (grant && (await looking.isAllowed({ rule: "judged", says: "", grant }))) return true;
  return found.length > 0 && readInvocations(command, place.cwd).invocations.length === 1;
}

export async function localCommand(command: string, place: Place, looking: Looking): Promise<Judged> {
  const fixed = await judgeCommand(command, place);
  const { creates } = fixed;
  if (looking.isAnswered) return { findings: [], creates };
  if (fixed.findings.length === 0 && isPlainRead(command)) return { findings: [], creates };
  const grant = commandGrant(command, place.cwd);
  const findings = fixed.findings.map((finding) => overWholeLine(finding, grant));
  if (!(await isAllAllowed(findings, looking))) return { findings, creates };
  const { inspected } = looking;
  if (inspected && (inspected.kind !== "safe" || inspected.isAlone)) return { findings: [], creates };
  if (await isSettled(command, place, findings, looking)) return { findings: [], creates };
  const verdict = await verdictOn(command, place, looking);
  if (verdict.kind === "safe") return { findings: [], creates };
  const rule = verdict.name === "infrastructure" ? "infrastructure" : "judged";
  const asked: Finding = { rule, says: verdict.why, ...(grant ? { grant } : {}) };
  return { findings: [...findings, asked], creates };
}
