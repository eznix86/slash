import type { Context } from "@earendil-works/chord/context";
import { defineDoc, defineExtension, hook, type HookApi, ToolTask } from "@earendil-works/pi-durable";
import { type QuestionDesk, REPLY_WAKES, replyTo } from "~/agent/questions/desk.ts";
import type { Judge } from "~/agent/questions/judge-model.ts";
import {
  ASKED_FOR,
  asNamed,
  changed,
  judgedBefore,
  ON_PRODUCTION,
  ruling,
  whyUnsure,
} from "~/agent/questions/on-machine.ts";
import type { Machines } from "~/agent/machines/open-machines.ts";
import type { Finding, Judged, Place, ToolUse, Workspace } from "~/agent/risk/finding.ts";
import { judge, judgeCommand } from "~/agent/risk/judge.ts";
import { hiddenFindings } from "~/agent/risk/hidden.ts";
import { productionFindings } from "~/agent/risk/machines.ts";
import type { Arguments } from "~/agent/terminals/action.ts";
import { checkedAs, furthest, toApprove, type Typed } from "~/agent/terminals/permission.ts";
import type { ShellLine } from "~/agent/terminals/shell-lines.ts";
import type { Terminals } from "~/agent/terminals/terminals.ts";
import { TERMINAL_TOOL } from "~/console/components/tool-words.ts";
import { READY_WITHIN_MS, Unreachable } from "~/machines/connections.ts";
import { autoTrust, isProduction, type ProductionReach, productionReach } from "~/machines/production.ts";
import { type Machine, machineName } from "~/machines/store.ts";
import { isRecord } from "~/support/guards.ts";
import type { Asked, Reply } from "~/support/question.ts";
import { unlessAborted } from "~/support/unless-aborted.ts";

export const SubagentDoc = defineDoc<{ title: string }>({
  kind: "slash.subagent",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ title: "" }),
  checkpointWhen: () => true,
});

const REFUSED =
  "It did not run. Do not try it another way: go on without it, or say in your answer that it is still to do.";

const nobodyCanApprove = (reason: string) =>
  `nobody can approve it here. It ${reason}, so it did not run. Go on another way, or say in your answer that the user has to do it.`;

function verdict(reply: Reply) {
  switch (reply.kind) {
    case "once":
    case "always":
      return undefined;
    case "refused": {
      const why = reply.reason ? ` Their reason: ${reply.reason}` : "";
      return { block: `not allowed by the user.${why} ${REFUSED}` };
    }
    case "nobody":
      return { block: nobodyCanApprove("is risky") };
    case "chosen":
    case "dismissed":
    case "goOn":
      return { block: `not allowed. ${REFUSED}` };
    default:
      return reply satisfies never;
  }
}

const unique = (values: string[]) => [...new Set(values)];

const VERBS = { bash: "Run", write: "Write", edit: "Edit", [TERMINAL_TOOL]: "Run" } as const;

const isGuarded = (name: string): name is keyof typeof VERBS => Object.hasOwn(VERBS, name);

const DOUBTS: Record<Exclude<ShellLine["kind"], "read">, Finding> = {
  unread: { rule: "unreadable", says: "runs a line that cannot be read, because keys changed it" },
  variable: { rule: "unreadable", says: "runs a program that a variable names" },
  history: { rule: "unreadable", says: "runs a line from the history of the shell, which cannot be read" },
};

const MAY_REACH: Finding = {
  rule: "reachesProduction",
  says: "may reach a production machine: the line cannot be read",
};

type Judging = { place: Place; reach: ProductionReach; isAsking: boolean; isAuto: boolean; hasMarked: boolean };

type Part = Judged & { subject: string };

async function commandPart(command: string, { place, reach, isAsking }: Judging, line?: ShellLine): Promise<Part> {
  const at = line?.kind === "unread" ? undefined : line?.at;
  if (isAsking) return { subject: command, ...(await judgeCommand(command, place, at)) };
  return { subject: command, findings: await productionFindings(command, reach), creates: [] };
}

async function judgedCall(call: ToolUse, judging: Judging): Promise<Part> {
  const subject = String(call.name === "bash" ? call.arguments.command : call.arguments.path);
  if (judging.isAsking || judging.isAuto) {
    const judged = await judge(call, judging.place);
    const isHidden = judging.isAuto && !judged.findings.some((finding) => finding.rule === "unreadable");
    return { subject, ...judged, findings: [...judged.findings, ...(isHidden ? hiddenFindings(subject) : [])] };
  }
  if (call.name === "bash") return commandPart(subject, judging);
  return { subject, findings: [], creates: [] };
}

async function callPart(call: ToolUse, isMarked: boolean, judging: Judging): Promise<Part> {
  const part = await judgedCall(call, judging);
  return isMarked ? { ...part, findings: [ON_PRODUCTION, ...part.findings] } : part;
}

async function linePart(line: ShellLine, row: string, isElsewhere: boolean, judging: Judging): Promise<Part> {
  const { isAsking, hasMarked } = judging;
  if (line.kind === "unread") {
    const findings = [...(isAsking ? [DOUBTS.unread] : []), ...(!isAsking && hasMarked ? [MAY_REACH] : [])];
    return { subject: row, findings, creates: [] };
  }
  const there = isElsewhere ? { ...line, at: { kind: "elsewhere" } as const } : line;
  const part = await commandPart(line.text, judging, there);
  if (line.kind === "read") return part;
  const read = part.findings.filter((finding) => finding.rule !== "unreadable");
  const doubts = isAsking ? [DOUBTS[line.kind]] : line.kind === "history" && hasMarked ? [MAY_REACH] : [];
  return { ...part, findings: [...doubts, ...read] };
}

async function typedParts({ lines, where, row, isEntered }: Typed, judging: Judging) {
  const parts: Part[] = [];
  let isThere = where === "production";
  for (const line of lines) {
    const part = await linePart(line, row, where === "elsewhere" || where === "production", judging);
    const findings = isThere ? [ON_PRODUCTION, ...part.findings] : part.findings;
    isThere ||= part.findings.some((finding) => finding.rule === "reachesProduction");
    parts.push({ ...part, findings });
  }
  if (where === "production" && isEntered && parts.length === 0) {
    parts.push({ subject: row, findings: [ON_PRODUCTION], creates: [] });
  }
  return parts;
}

const onProduction = (parts: Part[], why: string) =>
  parts.map((part) => ({
    ...part,
    findings: part.findings.map((finding) =>
      finding === ON_PRODUCTION ? { ...finding, says: `${finding.says}: ${why}` } : finding,
    ),
  }));

type OnMachines = { machine: Machine | undefined; saved: readonly Machine[]; isAuto: boolean };

type Approval = {
  risky: Part[];
  verb: (typeof VERBS)[keyof typeof VERBS];
  by: string | undefined;
  machine: Machine | undefined;
  terminal: string | undefined;
};

function approvalQuestion({ risky, verb, by, machine, terminal }: Approval) {
  const open = risky.flatMap((part) => part.findings);
  const grants = open.flatMap(({ grant }) => (grant ? [grant] : []));
  const isCovered = grants.length === open.length;
  const elsewhere = unique(open.flatMap((finding) => finding.folder ?? []));
  const question = {
    kind: "approval",
    ...(by === undefined ? {} : { by }),
    ...(machine ? asNamed(machine) : {}),
    verb,
    reason: unique(open.map((finding) => finding.says)).join(", "),
    subject: risky.map((part) => part.subject).join("\n"),
    ...(terminal === undefined ? {} : { terminal }),
    ...(isCovered ? { covers: unique(grants.map((grant) => grant.covers)).join(", ") } : {}),
    ...(elsewhere.length > 0 ? { folder: elsewhere.join(", ") } : {}),
  } satisfies Asked;
  return { question, onAlways: isCovered ? unique(grants.map((grant) => grant.key)) : [] };
}

export type ApprovalOptions = {
  desk: QuestionDesk;
  folder: string;
  isGlobal: boolean;
  person: boolean;
  isOn: () => Promise<boolean>;
  isScheduledRun: (context: Context) => Promise<boolean>;
  rootId: () => number;
  terminals: () => Terminals;
  machines: Machines;
  judge: Judge;
  lookWithinMs?: number;
};

export function approvals(options: ApprovalOptions) {
  const { desk, folder, isGlobal, person, isOn, isScheduledRun, rootId, terminals, machines, judge: judgeOf } = options;
  const { lookWithinMs = READY_WITHIN_MS } = options;

  async function workspaceOn(name: string, context: Context): Promise<Workspace | undefined> {
    const late = AbortSignal.timeout(lookWithinMs);
    const look = async () => (await machines.env(name, context)).workspace(context);
    try {
      return await unlessAborted(look(), late);
    } catch (error) {
      if (late.aborted || error instanceof Unreachable) return undefined;
      throw error;
    }
  }

  async function terminalParts(args: Arguments, task: number, judging: Judging) {
    if (!judging.isAsking && !judging.hasMarked) return { parts: [], terminal: undefined };
    const wanted = await toApprove(args, terminals(), judging.reach);
    switch (wanted.kind) {
      case "none":
        return { parts: [], terminal: undefined };
      case "open":
        return { parts: [await commandPart(wanted.command, judging)], terminal: undefined };
      case "type": {
        const parts = await typedParts(wanted, judging);
        const reaches = parts.some((part) => part.findings.some((finding) => finding.rule === "reachesProduction"));
        const as = furthest(
          wanted.where,
          wanted.leadsElsewhere ? "elsewhere" : wanted.where,
          reaches ? "production" : wanted.where,
        );
        if (wanted.touches !== undefined) terminals().noteChecked(task, checkedAs(wanted.touches, as, judging.reach));
        return { parts, terminal: wanted.id };
      }
    }
  }

  async function findingsFor(call: ToolUse, api: HookApi, context: Context, { machine, saved, isAuto }: OnMachines) {
    const isMarked = machine !== undefined && (await isProduction(machine, saved));
    const isAsking = await isOn();
    const cwd = (await api.agent(context)).cwd ?? folder;
    const made = new Set(await desk.made(context));
    const reach = productionReach(saved);
    const needsWorkspace = (isAuto || isAsking) && machine?.folder !== undefined;
    const workspace = needsWorkspace ? await workspaceOn(machineName(machine), context) : undefined;
    const place = { cwd, isGlobal, made, machine, reach, workspace };
    const hasMarked = saved.some((one) => one.production);
    const judging = { place, reach, isAsking, isAuto, hasMarked };

    return call.name === TERMINAL_TOOL
      ? terminalParts(call.arguments as Arguments, api.taskId, judging)
      : { parts: [await callPart(call, isMarked, judging)], terminal: undefined };
  }

  async function asker(api: HookApi, inBackground: boolean, context: Context) {
    if (api.conversationId !== rootId()) {
      const title = (await api.snapshot(SubagentDoc, api.conversationId, context))?.title;
      return title ? `the subagent "${title}"` : "a subagent";
    }
    if (await isScheduledRun(context)) return "a scheduled run";
    return inBackground ? "a background command" : undefined;
  }

  return defineExtension({
    name: "approvals",
    hooks: [
      hook(ToolTask, {
        beforeTool: async (call, api, context) => {
          if (!isGuarded(call.name)) return undefined;
          const reply = await replyTo(api, context);
          const refusal = reply && verdict(reply);
          if (refusal) return refusal;
          const saved = await machines.latest();
          const named = call.arguments.machine;
          const machine = saved.find((one) => machineName(one) === named);
          const judged = machine
            ? await api.memo<Machine>(ASKED_FOR, machine, context)
            : await api.memo<Machine>(ASKED_FOR, context);
          if (judged && !Bun.deepEquals(judged, machine)) {
            return { block: changed(judged, machine, reply ? undefined : "the call was starting") };
          }
          if (named !== undefined && !machine) return undefined;
          const trust = call.name === "bash" && machine ? await autoTrust(machine, saved) : undefined;
          const isAuto = trust?.kind === "auto";
          const { parts, terminal } = await findingsFor(call, api, context, { machine, saved, isAuto });
          const granted = await desk.granted(context);
          const isOpen = ({ grant }: Finding) => isAuto || !grant || !granted.includes(grant.key);
          const asked = reply ? [] : parts.map((part) => ({ ...part, findings: part.findings.filter(isOpen) }));
          let risky = asked.filter((part) => part.findings.length > 0);
          if (trust?.kind === "unsure") risky = onProduction(risky, whyUnsure(trust));
          const findings = risky.flatMap((part) => part.findings);
          if (isAuto && findings.length > 0 && findings.every((one) => one === ON_PRODUCTION)) {
            const toJudge = { machine: machine!, command: String(call.arguments.command), judge: call.arguments.judge };
            const ruled = await ruling(toJudge, { judge: judgeOf, latest: machines.latest, api, context });
            if (ruled.kind === "run") return undefined;
            if (ruled.kind === "block") return { block: ruled.block };
            risky = onProduction(risky, ruled.why);
          }
          const reasons = unique(risky.flatMap((part) => part.findings).map((finding) => finding.says));
          if (reasons.length === 0) {
            await desk.noteMade(unique(parts.flatMap((part) => part.creates)), context);
            return undefined;
          }
          if (!person) return { block: nobodyCanApprove(reasons.join(" and ")) };
          const by = await asker(api, call.arguments.background === true, context);
          const verb = VERBS[call.name];
          const { question, onAlways } = approvalQuestion({ risky, verb, by, machine, terminal });
          await desk.ask(api.taskId, question, context, onAlways);
          return { sleep: { signals: REPLY_WAKES } };
        },
        afterTool: async (call, result, api, context) => {
          if (call.name !== "bash" || result.diagnostics?.some(({ code }) => code === "blocked")) return undefined;
          const judgement = (await judgedBefore(api, context))?.judgement;
          if (judgement?.kind !== "safe" || (await replyTo(api, context))) return undefined;
          const details = isRecord(result.details) ? result.details : {};
          return { ...result, details: { ...details, judged: `${judgement.by}: safe` } };
        },
      }),
    ],
  });
}
