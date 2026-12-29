import type { Context } from "@earendil-works/chord/context";
import { defineDoc, defineExtension, hook, type HookApi, ToolTask } from "@earendil-works/pi-durable";
import { type QuestionDesk, replyTo, wakesOn } from "~/agent/questions/desk.ts";
import { allowedSites, answeredSite, askSite } from "~/agent/questions/site-question.ts";
import type { Held, Inspections } from "~/agent/questions/inspections.ts";
import { cannotInspect, reasonOf, toldAgent } from "~/agent/questions/inspection-words.ts";
import type { Judge } from "~/agent/questions/judge-model.ts";
import { localCommand, type Looking } from "~/agent/questions/local-command.ts";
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
import { readInvocations } from "~/agent/risk/invocations.ts";
import { isRulesFile, writesRules } from "~/agent/risk/guarded.ts";
import { RULES } from "~/agent/risk/rules.ts";
import { toolPath } from "~/agent/risk/place.ts";
import { judge, judgeCommand, runsSlash } from "~/agent/risk/judge.ts";
import { hiddenFindings } from "~/agent/risk/hidden.ts";
import { productionFindings } from "~/agent/risk/machines.ts";
import { PRODUCTION_SENTENCE, sentence } from "~/agent/risk/sentence.ts";
import type { Arguments } from "~/agent/terminals/action.ts";
import { checkedAs, furthest, toApprove, type Typed } from "~/agent/terminals/permission.ts";
import type { ShellLine } from "~/agent/terminals/shell-lines.ts";
import type { Terminals } from "~/agent/terminals/terminals.ts";
import { TERMINAL_TOOL } from "~/console/components/tool-words.ts";
import { READY_WITHIN_MS } from "~/machines/connections.ts";
import { Unreachable } from "~/machines/unreachable.ts";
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

const nobodyCanApprove = (says: readonly string[]) =>
  `nobody can approve it here, so it did not run. ${says.map(sentence).join(" ")} Go on another way, or say in your answer that the user has to do it.`;

function toldOf({ tool, findings }: Held) {
  if (tool !== undefined) return cannotInspect(tool);
  return findings.length > 0 ? toldAgent(findings) : undefined;
}

function verdict(reply: Reply, held: Held | undefined) {
  const told = held && toldOf(held);
  const found = told ? ` ${told}` : "";
  switch (reply.kind) {
    case "once":
    case "always":
    case "everywhere":
      return undefined;
    case "refused": {
      const why = reply.reason ? ` Their reason: ${reply.reason}` : "";
      return { block: `not allowed by the user.${why} ${REFUSED}${found}` };
    }
    case "nobody":
      return { block: `${nobodyCanApprove(["is risky"])}${found}` };
    case "chosen":
    case "dismissed":
    case "goOn":
      return { block: `not allowed. ${REFUSED}` };
    default:
      return reply satisfies never;
  }
}

const MOST_LOOKS = 3;

const CHANGING = `it did not run: the files it runs changed each time they were read. ${REFUSED}`;

type Decision =
  | { block: string }
  | { sleep: { signals: ReturnType<typeof wakesOn> } }
  | { arguments: Record<string, string | number | boolean> }
  | undefined;

const unique = (values: string[]) => [...new Set(values)];

const VERBS = {
  bash: "Run",
  grep: "Search",
  read: "Read",
  write: "Write",
  edit: "Edit",
  [TERMINAL_TOOL]: "Run",
} as const;

const isReader = (name: string) => name === "read" || name === "grep";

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

const IN_TERMINAL: Finding = { rule: "slashTerminal", says: "starts slash in a terminal" };

const OUTSIDE_SANDBOX: Finding = {
  rule: "outsideSandbox",
  says: "runs outside the sandbox, where your sandbox rules do not hold",
  grant: { key: "terminal:outside-sandbox", covers: "the terminal tool" },
};

type Judging = {
  place: Place;
  reach: ProductionReach;
  isAsking: boolean;
  isConfined: boolean;
  isUnbound: boolean;
  isAuto: boolean;
  hasMarked: boolean;
  looking: Looking;
};

type Part = Judged & { subject: string };

const CHANGES_RULES: Finding = { rule: "slashFiles", says: RULES.slashFiles.says };

function changesRules(command: string, { cwd, machine }: Place) {
  return !machine && readInvocations(command, cwd).invocations.some(writesRules);
}

const isRulesWrite = ({ name, arguments: args }: ToolUse, { cwd, machine }: Place) =>
  !machine && (name === "write" || name === "edit") && isRulesFile(toolPath(String(args.path ?? ""), cwd));

async function commandPart(command: string, judging: Judging, line?: ShellLine): Promise<Part> {
  const { place, reach, isAsking } = judging;
  const at = line?.kind === "unread" ? undefined : line?.at;
  if (isAsking) return { subject: command, ...(await judgeCommand(command, place, at)) };
  const isRules = judging.isConfined && changesRules(command, place);
  const findings = await productionFindings(command, reach);
  return { subject: command, findings: [...(isRules ? [CHANGES_RULES] : []), ...findings], creates: [] };
}

function inTerminal(part: Part, { isAsking, place }: Judging): Part {
  if (!isAsking || !runsSlash(part.subject, place.cwd)) return part;
  return { ...part, findings: [IN_TERMINAL, ...part.findings] };
}

type TerminalParts = { parts: Part[]; terminal: string | undefined };

function outsideSandbox({ parts, terminal }: TerminalParts, args: Arguments): TerminalParts {
  const { action, id, command, text, keys = [] } = args;
  if (action !== "open" && action !== "type") return { parts, terminal };
  const sent = action === "open" ? (command ?? "your shell") : [text, ...keys].filter(Boolean).join(" ");
  const [first = { subject: sent, findings: [], creates: [] }, ...rest] = parts;
  const marked = { ...first, findings: [OUTSIDE_SANDBOX, ...first.findings] };
  return { parts: [marked, ...rest], terminal: action === "type" ? (terminal ?? id) : terminal };
}

async function judgedCall(call: ToolUse, judging: Judging): Promise<Part> {
  const subject = String(call.name === "bash" ? call.arguments.command : (call.arguments.path ?? "."));
  if (judging.isAsking && call.name === "bash" && !judging.place.machine) {
    return { subject, ...(await localCommand(subject, judging.place, judging.looking)) };
  }
  if (judging.isAsking || judging.isAuto) {
    const judged = await judge(call, judging.place);
    const isHidden = judging.isAuto && !judged.findings.some((finding) => finding.rule === "unreadable");
    return { subject, ...judged, findings: [...judged.findings, ...(isHidden ? hiddenFindings(subject) : [])] };
  }
  if (call.name === "bash") return commandPart(subject, judging);
  const isRules = judging.isConfined && isRulesWrite(call, judging.place);
  return { subject, findings: isRules ? [CHANGES_RULES] : [], creates: [] };
}

async function callPart(call: ToolUse, isMarked: boolean, judging: Judging): Promise<Part> {
  const part = await judgedCall(call, judging);
  return isMarked && !isReader(call.name) ? { ...part, findings: [ON_PRODUCTION, ...part.findings] } : part;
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
    findings: part.findings.flatMap((finding) =>
      finding === ON_PRODUCTION ? [finding, { rule: finding.rule, says: why }] : [finding],
    ),
  }));

type OnMachines = { machine: Machine | undefined; saved: readonly Machine[]; isAuto: boolean };

type Approval = {
  risky: Part[];
  verb: (typeof VERBS)[keyof typeof VERBS];
  by: string | undefined;
  machine: Machine | undefined;
  terminal: string | undefined;
  keeps: boolean;
  note: string | undefined;
};

function isAsRun({ subject, findings }: Part, tool: string, machine: Machine | undefined) {
  const run = [subject, subject.trim()].map((text) => text.replaceAll("\n", "↵"));
  const named = [...run, ...run.map((text) => `${tool} ${text}`)];
  const there = machine ? named.map((text) => `${text} on ${machineName(machine)}`) : [];
  return findings.every(({ grant }) => !grant || [...named, ...there].includes(grant.covers));
}

function reasonsFor(says: string[], isThere: boolean) {
  if (!isThere) return says.map(sentence);
  const others = says.filter((one) => one !== ON_PRODUCTION.says);
  return others.length > 0 ? others.map(sentence) : [PRODUCTION_SENTENCE];
}

const PRODUCTION_RULES = new Set<Finding["rule"]>(["reachesProduction", "infrastructure"]);

function inspectionQuestion(held: Held, command: string, by: string | undefined) {
  return {
    kind: "approval",
    ...(by === undefined ? {} : { by }),
    verb: held.verb,
    isShort: true,
    ...(held.kind === "unsafe" ? { mark: held.kind } : {}),
    ...reasonOf(held.findings, held.notes),
    subject: command,
  } satisfies Asked;
}

function toolGrant(command: string, cwd: string) {
  const line = command.trim();
  const covers = line.replaceAll("\n", "↵");
  return {
    key: JSON.stringify(["inspect", line, cwd]),
    everywhere: JSON.stringify(["inspect", line]),
    covers,
  };
}

type ToolAsked = { tool: string; command: string; cwd: string; by: string | undefined; keeps: boolean };

function toolQuestion({ tool, command, cwd, by, keeps }: ToolAsked) {
  const { key, everywhere, covers } = toolGrant(command, cwd);
  const question = {
    kind: "approval",
    ...(by === undefined ? {} : { by }),
    verb: "Install",
    isShort: true,
    reason: cannotInspect(tool),
    subject: command,
    covers,
    exact: true,
    ...(keeps ? { lasting: true } : {}),
  } satisfies Asked;
  const onEverywhere = keeps ? { onEverywhere: [{ key: everywhere, covers }] } : {};
  return { question, grants: { onAlways: [key], ...onEverywhere } };
}

type Approved = ReturnType<typeof approvalQuestion>;

function withInspection({ question, grants }: Approved, held: Held | undefined) {
  if (!held || (held.findings.length === 0 && held.tool === undefined)) return { question, grants };
  const notes = held.tool === undefined ? held.notes : [cannotInspect(held.tool)];
  const { reason, more } = reasonOf(held.findings, notes);
  const { covers: _covers, exact: _exact, lasting: _lasting, ...once } = question;
  const marked = held.kind === "unsafe" ? { mark: held.kind } : {};
  const joined = { ...once, ...marked, reason: `${question.reason}\n${reason}`, ...(more ? { more } : {}) };
  return { question: joined satisfies Asked, grants: {} };
}

function approvalQuestion({ risky, verb, by, machine, terminal, keeps, note }: Approval) {
  const open = risky.flatMap((part) => part.findings);
  const grants = open.flatMap(({ grant }) => (grant ? [grant] : []));
  const isCovered = grants.length === open.length;
  const elsewhere = unique(open.flatMap((finding) => finding.folder ?? []));
  const isProduction = machine?.production === true || open.some(({ rule }) => PRODUCTION_RULES.has(rule));
  const lasting = keeps && isCovered && !isProduction && !open.includes(OUTSIDE_SANDBOX);
  const isThere = machine?.production === true || open.includes(ON_PRODUCTION);
  const exact = risky.every((part) => isAsRun(part, verb.toLowerCase(), machine));
  const says = unique(open.map((finding) => finding.says));
  const question = {
    kind: "approval",
    ...(by === undefined ? {} : { by }),
    ...(machine ? asNamed(machine) : {}),
    verb,
    ...(isThere ? { production: true } : {}),
    reason: [...reasonsFor(says, isThere && machine !== undefined), ...(note ? [note] : [])].join("\n"),
    subject: risky.map((part) => part.subject).join("\n\n"),
    ...(terminal === undefined ? {} : { terminal }),
    ...(isCovered ? { covers: unique(grants.map((grant) => grant.covers)).join(", ") } : {}),
    ...(isCovered && exact ? { exact } : {}),
    ...(lasting ? { lasting } : {}),
    ...(elsewhere.length > 0 ? { folder: elsewhere.join(", ") } : {}),
  } satisfies Asked;
  const onAlways = isCovered ? unique(grants.map((grant) => grant.key)) : [];
  const onEverywhere = grants.map(({ key, everywhere, covers }) => ({ key: everywhere ?? key, covers }));
  return { question, grants: { onAlways, ...(lasting ? { onEverywhere } : {}) } };
}

export type ApprovalOptions = {
  desk: QuestionDesk;
  folder: string;
  isGlobal: boolean;
  person: boolean;
  isOn: () => Promise<boolean>;
  isConfined?: () => Promise<boolean>;
  isUnbound?: () => Promise<boolean>;
  isScheduledRun: (context: Context) => Promise<boolean>;
  rootId: () => number;
  terminals: () => Terminals;
  machines: Machines;
  judge: Judge;
  inspections: Inspections;
  isJob?: boolean;
  isWatched?: () => boolean;
  lookWithinMs?: number;
  approve?: (command: string, hosts: string[]) => void;
};

export function approvals(options: ApprovalOptions) {
  const { desk, folder, isGlobal, person, isOn, isScheduledRun, rootId, terminals, machines, judge: judgeOf } = options;
  const { lookWithinMs = READY_WITHIN_MS, isConfined = async () => false } = options;
  const { isUnbound = async () => false, inspections, isJob = false, isWatched = () => true } = options;

  const canAsk = () => person && !(isJob && !isWatched());

  async function inspectionOf(call: ToolUse, reply: Reply | undefined, api: HookApi, context: Context) {
    if (call.name !== "bash" || call.arguments.machine !== undefined) return undefined;
    if (reply && !(await inspections.recall(api, context))) return undefined;
    const cwd = (await api.agent(context)).cwd ?? folder;
    const sites = await allowedSites(api, context);
    return inspections.look(String(call.arguments.command), cwd, api, context, { canAsk: canAsk(), sites });
  }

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
    const isQuiet = !judging.isAsking && !judging.hasMarked && !judging.isConfined;
    if (isQuiet) return { parts: [], terminal: undefined };
    const wanted = await toApprove(args, terminals(), judging.reach);
    switch (wanted.kind) {
      case "none":
        return { parts: [], terminal: undefined };
      case "open":
        return { parts: [inTerminal(await commandPart(wanted.command, judging), judging)], terminal: undefined };
      case "type": {
        const parts = await typedParts(wanted, judging);
        const reaches = parts.some((part) => part.findings.some((finding) => finding.rule === "reachesProduction"));
        const as = furthest(
          wanted.where,
          wanted.leadsElsewhere ? "elsewhere" : wanted.where,
          reaches ? "production" : wanted.where,
        );
        if (wanted.touches !== undefined) terminals().noteChecked(task, checkedAs(wanted.touches, as, judging.reach));
        return { parts: parts.map((part) => inTerminal(part, judging)), terminal: wanted.id };
      }
    }
  }

  async function findingsFor(call: ToolUse, looking: Looking, { machine, saved, isAuto }: OnMachines) {
    const { api, context } = looking;
    const isMarked = machine !== undefined && (await isProduction(machine, saved));
    const isAsking = await isOn();
    const cwd = (await api.agent(context)).cwd ?? folder;
    const made = new Set(await desk.made(context));
    const reach = productionReach(saved);
    const needsWorkspace = (isAuto || isAsking) && !isReader(call.name) && machine?.folder !== undefined;
    const workspace = needsWorkspace ? await workspaceOn(machineName(machine), context) : undefined;
    const place = { cwd, isGlobal, made, machine, reach, workspace };
    const hasMarked = saved.some((one) => one.production);
    const sandboxed = { isConfined: await isConfined(), isUnbound: await isUnbound() };
    const judging = { place, reach, isAsking, ...sandboxed, isAuto, hasMarked, looking };
    if (call.name !== TERMINAL_TOOL) return { parts: [await callPart(call, isMarked, judging)], terminal: undefined };

    const args = call.arguments as Arguments;
    const judged = await terminalParts(args, api.taskId, judging);
    return judging.isUnbound ? outsideSandbox(judged, args) : judged;
  }

  async function asker(api: HookApi, inBackground: boolean, context: Context) {
    if (api.conversationId !== rootId()) {
      const title = (await api.snapshot(SubagentDoc, api.conversationId, context))?.title;
      return title ? `the subagent "${title}"` : "a subagent";
    }
    if (await isScheduledRun(context)) return "a scheduled run";
    return inBackground ? "a background command" : undefined;
  }

  async function refusedSite(call: ToolUse, api: HookApi, context: Context) {
    const answered = await answeredSite(api, context);
    const refusal = answered && verdict(answered.reply, undefined);
    if (refusal && answered.reply.kind !== "dismissed") {
      await inspections.notedSite(answered.host, String(call.arguments.command));
    }
    return refusal;
  }

  async function approveSites(call: ToolUse, decision: Decision, api: HookApi, context: Context) {
    if (call.name !== "bash" || (decision && !("arguments" in decision))) return;
    const hosts = await allowedSites(api, context);
    const command = String(decision?.arguments.command ?? call.arguments.command);
    if (hosts.length > 0) options.approve?.(command, hosts);
  }

  async function decide(call: ToolUse, api: HookApi, context: Context, round = 0): Promise<Decision> {
    if (round === MOST_LOOKS) return { block: CHANGING };
    if (!isGuarded(call.name)) return undefined;
    const reply = await replyTo(api, context, await inspections.wakeKey(api, context));
    const refusal = reply && verdict(reply, await inspections.recall(api, context));
    if (refusal) return refusal;
    const siteRefused = call.name === "bash" ? await refusedSite(call, api, context) : undefined;
    if (siteRefused) return siteRefused;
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
    const granted = await desk.granted(context);
    let kept: ReturnType<QuestionDesk["everywhere"]> | undefined;
    const everywhere = () => (kept ??= desk.everywhere());
    const isAllowed = async ({ rule, grant }: Finding) => {
      if (!grant) return false;
      if (granted.includes(grant.key)) return true;
      if (machine?.production || PRODUCTION_RULES.has(rule)) return false;
      return (await everywhere()).keys.includes(grant.everywhere ?? grant.key);
    };
    const inspected = await inspectionOf(call, reply, api, context);
    if (inspected?.wanted) {
      const { wanted } = inspected;
      if (canAsk()) {
        const by = await asker(api, call.arguments.background === true, context);
        return askSite(api, context, { ...wanted, desk, by });
      }
      await inspections.notedSite(wanted.host, String(call.arguments.command));
    }
    const run = inspected?.runs ? { arguments: { ...call.arguments, command: inspected.runs } } : undefined;
    const answered = { isAnswered: reply !== undefined, inspected };
    const looking = { desk, judge: judgeOf, isAllowed, ...answered, api, context };
    const { parts, terminal } = await findingsFor(call, looking, { machine, saved, isAuto });
    const open = async (findings: Finding[]) => {
      const settled = await Promise.all(findings.map(async (one) => !isAuto && (await isAllowed(one))));
      return findings.filter((_, at) => !settled[at]);
    };
    const asked = reply
      ? []
      : await Promise.all(parts.map(async (part) => ({ ...part, findings: await open(part.findings) })));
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
    const isAnswered = reply !== undefined && (await inspections.isAsked(api, context));
    const command = String(call.arguments.command);
    const cwd = (await api.agent(context)).cwd ?? folder;
    const isGranted = async () => {
      const { key, everywhere: anywhere } = toolGrant(command, cwd);
      return granted.includes(key) || (await everywhere()).keys.includes(anywhere);
    };
    const isDoubted =
      !isAnswered && inspected && inspected.kind !== "safe" && !(inspected.kind === "unknown" && (await isGranted()));
    const doubt = isDoubted && (inspected.kind === "unsafe" || (await isOn())) ? inspected : undefined;
    if (reasons.length === 0 && !doubt) {
      await desk.noteMade(unique(parts.flatMap((part) => part.creates)), context);
      if (inspected && !(await inspections.isCurrent(api, context))) return decide(call, api, context, round + 1);
      if (reply?.kind === "once" && isAnswered && inspected) await inspections.accept(inspected);
      return run;
    }
    if (!person || (doubt && isJob && !isWatched())) {
      if (!doubt) return { block: nobodyCanApprove(reasons) };
      await inspections.noted(doubt, command);
      const why = reasons.length > 0 ? reasons : ["was not found safe"];
      return { block: `${nobodyCanApprove(why)} ${toldOf(doubt)}` };
    }
    const by = await asker(api, call.arguments.background === true, context);
    if (doubt) await inspections.markAsked(api, context);
    if (doubt && reasons.length === 0) {
      const wakes = await inspections.wakeKey(api, context);
      if (doubt.tool !== undefined) {
        const { keeps } = await everywhere();
        const { question, grants } = toolQuestion({ tool: doubt.tool, command, cwd, by, keeps });
        await desk.ask(api.taskId, question, context, { ...grants, wakes });
      } else {
        await desk.ask(api.taskId, inspectionQuestion(doubt, command, by), context, { wakes });
      }
      return { sleep: { signals: wakesOn(wakes) } };
    }
    const { damaged, keeps } = await everywhere();
    const verb = VERBS[call.name];
    const note = damaged === undefined ? undefined : desk.sayOnce(damaged);
    const asking = approvalQuestion({ risky, verb, by, machine, terminal, keeps, note });
    const { question, grants } = withInspection(asking, inspected);
    const wakes = await inspections.wakeKey(api, context);
    await desk.ask(api.taskId, question, context, { ...grants, wakes });
    return { sleep: { signals: wakesOn(wakes) } };
  }

  return defineExtension({
    name: "approvals",
    hooks: [
      hook(ToolTask, {
        beforeTool: async (call, api, context) => {
          const decision = await decide(call, api, context);
          await approveSites(call, decision, api, context);
          return decision;
        },
        afterTool: async (call, result, api, context) => {
          if (call.name !== "bash") return undefined;
          const isBlocked = result.diagnostics?.some(({ code }) => code === "blocked") === true;
          const isStopped = result.diagnostics?.some(({ code }) => code === "aborted") === true;
          const inspected = await inspections.after(result, !isBlocked && !isStopped, api, context);
          if (isBlocked) return inspected;
          const judgement = (await judgedBefore(api, context))?.judgement;
          if (judgement?.kind !== "safe" || (await replyTo(api, context, await inspections.wakeKey(api, context)))) {
            return inspected;
          }
          const marked = inspected ?? result;
          const details = isRecord(marked.details) ? marked.details : {};
          return { ...marked, details: { ...details, judged: `${judgement.by}: safe` } };
        },
      }),
    ],
  });
}
