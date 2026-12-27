import { posix } from "node:path";
import type { Finding, Judged, Place, ToolUse, Workspace } from "~/agent/risk/finding.ts";
import { grantFor } from "~/agent/risk/grant.ts";
import { fromEveryFolder, type Invocation, readInvocations } from "~/agent/risk/invocations.ts";
import { globally } from "~/agent/risk/outside.ts";
import { isFreeRemotely, isScratchThere, START_FOLDER, targetOf } from "~/agent/risk/place.ts";
import { brokenReading, NEVER_KEPT, type Rule, RULES, RISKY_WORD, unreadableSays } from "~/agent/risk/rules.ts";
import type { Word } from "~/agent/risk/shell.ts";
import { hostNamesIn, logsIn, operandsOf, portIn, sshCall } from "~/agent/risk/ssh.ts";
import { has, hasLetter, literal, valueOf } from "~/agent/risk/words.ts";
import { copyOf, replacedBy, writtenTo } from "~/agent/risk/written.ts";
import type { ProductionReach } from "~/machines/production.ts";
import type { Found } from "~/machines/scripts.ts";
import { type Machine, machineName } from "~/machines/store.ts";
import { isWithin } from "~/support/within.ts";

const COPIES = new Set(["scp", "rsync"]);
const REMOTE_PATH = /^([a-z+]+:\/\/[^/]+|(?:[^/@:]+@)?(?:\[[^\]]*\]|[^/:@[]+)(?=:))/;
const ONLY_A_VALUE = /^(\$\{?\w+\}?|\$\(.*\)|`.*`)$/;
const NOT_PLACEABLE = /^(~|\$\{?HOME\b|\$\()/;

function withVariables({ text }: Word, variables: ReadonlyMap<string, Word>) {
  return text.replace(/\$\{?(\w+)\}?/g, (written, name: string) => {
    const value = variables.get(name);
    return value && !value.isDynamic ? value.text : written;
  });
}

function atPort(target: string, port: string | undefined) {
  if (port === undefined || target.includes("://")) return target;
  const [, user = "", host = ""] = /^(.*@)?(.*)$/.exec(target) ?? [];
  return `ssh://${user}${host.includes(":") && !host.startsWith("[") ? `[${host}]` : host}:${port}`;
}

const ONE_HOST = new Set(["sftp", "ssh-copy-id"]);

function sshOptions({ program, args }: Invocation) {
  if (program === "rsync") return (valueOf(args, "-e", "--rsh")[0]?.text.split(/\s+/) ?? []).map(literal);
  return logsIn(program) ? sshCall(program, args).options : args;
}

function connectedTo(invocation: Invocation) {
  const { program, args, variables, isFed } = invocation;
  const isLogin = logsIn(program) || ONE_HOST.has(program);
  if (!isLogin && !COPIES.has(program)) return [];
  const known = (word: Word) => withVariables(word, variables);
  const options = sshOptions(invocation);
  const port = portIn(program === "rsync" ? "ssh" : program, options);
  const named = hostNamesIn(options).map((host) => atPort(host, port));
  if (isLogin) {
    const { host } = sshCall(program, args);
    if (!host) return isFed ? ["$input"] : named;
    const text = known(host);
    const [, beforePath] = program === "sftp" ? (REMOTE_PATH.exec(text) ?? []) : [];
    return [...named, atPort(beforePath ?? text, port)];
  }
  const operands = operandsOf(program, args).map(known);
  const remote = operands.flatMap((text) => REMOTE_PATH.exec(text)?.[1] ?? []);
  const unknown = remote.length > 0 ? [] : operands.filter((text) => ONLY_A_VALUE.test(text));
  return [...named, ...remote.map((host) => atPort(host, port)), ...unknown];
}

export async function reachingProduction(invocation: Invocation, reach: ProductionReach): Promise<Finding[]> {
  const found: Finding[] = [];
  for (const target of connectedTo(invocation)) {
    const reached = await reach(target);
    switch (reached.kind) {
      case "production":
        found.push({ rule: "reachesProduction", says: `reaches ${reached.name}, a production machine` });
        break;
      case "unknown":
        found.push({ rule: "reachesProduction", says: "may reach a production machine: the host is not known" });
        break;
      case "elsewhere":
        break;
      default:
        reached satisfies never;
    }
  }
  return found;
}

export async function productionFindings(command: string, reach: ProductionReach): Promise<Finding[]> {
  try {
    return await reachedBy(command, reach);
  } catch {
    return [UNREAD_REACH];
  }
}

const UNREAD_REACH: Finding = {
  rule: "reachesProduction",
  says: "may reach a production machine: the command cannot be read",
};

async function reachedBy(command: string, reach: ProductionReach) {
  const found: Finding[] = [];
  for (const invocation of readInvocations(command, START_FOLDER).invocations) {
    found.push(...(await reachingProduction(invocation, reach)));
  }
  return [...new Map(found.map((finding) => [finding.says, finding])).values()];
}

const NO_DESTINATION = "$destination";

async function logsIntoProduction(command: string, reach: ProductionReach) {
  if ((await productionFindings(command, reach)).length > 0) return true;
  for (const { program, args } of readInvocations(command, START_FOLDER).invocations) {
    if (!logsIn(program)) continue;
    if (!sshCall(program, args).host && (await reach(NO_DESTINATION)).kind !== "elsewhere") return true;
    for (const { text } of args) {
      if (!text.startsWith("-") && (await reach(text)).kind === "production") return true;
    }
  }
  return false;
}

type Running = readonly { name: string; command: string }[];

export async function isInProduction(running: Running, reach: ProductionReach) {
  try {
    return await anyInProduction(running, reach);
  } catch {
    return true;
  }
}

async function anyInProduction(running: Running, reach: ProductionReach) {
  for (const { name, command } of running) {
    const isLogin = logsIn(name) || name === "mosh-client";
    const isRead = readInvocations(command, START_FOLDER).invocations.some(({ program }) => logsIn(program));
    if (isLogin && !isRead && (await reach(NO_DESTINATION)).kind !== "elsewhere") return true;
    if (await logsIntoProduction(command, reach)) return true;
  }
  return false;
}

const isThereIn = ({ path }: Found, { folder }: Workspace) => isWithin(path, folder) && !path.split("/").includes("..");

function folderBeforePattern(path: string) {
  const { dir, base } = posix.parse(path);
  return /[*?[]/.test(dir) || base.startsWith(".") ? undefined : dir;
}

async function isHeld(words: Word[], { cwd, variables }: Invocation, workspace: Workspace) {
  const paths: string[] = [];
  for (const word of words) {
    const target = targetOf(word, cwd, variables);
    if (target.kind === "scratch") continue;
    if (target.kind === "unknown" || NOT_PLACEABLE.test(withVariables(word, variables))) return false;
    const path = word.isPattern ? folderBeforePattern(target.written) : target.written;
    if (path === undefined) return false;
    paths.push(path);
  }
  const found = await workspace.look(paths);
  return found !== undefined && found.every((one) => isThereIn(one, workspace));
}

async function writesOverAFile(invocation: Invocation, workspace: Workspace) {
  const { program, args, cwd, variables, overwritten } = invocation;
  const pathOf = (word: Word) => {
    const target = targetOf(word, cwd, variables);
    return target.kind === "path" && !isScratchThere(posix.resolve(target.written), invocation) ? [target.written] : [];
  };
  const logs = new Set(overwritten.flatMap(pathOf).filter((path) => path.endsWith(".log")));
  const paths = replacedBy(invocation).flatMap(pathOf);
  const copy = has(args, "--no-clobber") || hasLetter(args, "n") ? undefined : copyOf(invocation);
  const targets = [
    ...replacedBy(invocation),
    ...(copy ? [copy.into] : []),
    ...(program === "mv" ? (copy?.sources ?? []) : []),
  ];
  if (targets.some((word) => word.isPattern)) return true;
  if (copy) {
    const into = pathOf(copy.into);
    const [destination] = (await workspace.look(into)) ?? [];
    const inside = (folder: string) => copy.sources.map((source) => posix.join(folder, posix.basename(source.text)));
    paths.push(...(destination?.kind === "folder" ? inside(destination.path) : into));
  }
  const found = await workspace.look(paths.filter((path) => !logs.has(path)));
  return found === undefined || found.some(({ kind }) => kind === "file");
}

async function rulesFor(invocation: Invocation, cwd: string, workspace: Workspace | undefined) {
  const folders = { cwd, isGlobal: false, made: new Set<string>() };
  const rules: (keyof typeof RULES)[] = [];
  for (const [rule, { matches }] of Object.entries(RULES) as [keyof typeof RULES, Rule][]) {
    if (await matches(invocation, folders)) rules.push(rule);
  }
  const { isNested, isAfterLink } = invocation;
  if (!workspace || !rules.includes("outside") || isNested || isAfterLink || globally(invocation)) return rules;
  const written = writtenTo(invocation).filter((word) => !isFreeRemotely(word, invocation));
  if (!(await isHeld(written, invocation, workspace))) return rules;
  const rest = rules.filter((rule) => rule !== "outside");
  return (await writesOverAFile(invocation, workspace)) ? [...rest, "overwrites" as const] : rest;
}

const onThatMachine = ({ host, folder = "" }: Machine, ...what: string[]) =>
  JSON.stringify(["machine", host, folder, ...what]);

type OnMachine = Place & { machine: Machine };

async function ofCommand(command: string, place: OnMachine): Promise<Judged> {
  try {
    return await ofReadCommand(command, place);
  } catch {
    return { findings: [brokenReading()], creates: [] };
  }
}

async function ofReadCommand(command: string, { machine, reach, workspace }: OnMachine): Promise<Judged> {
  const cwd = workspace?.folder ?? START_FOLDER;
  const { invocations, unreadable } = readInvocations(command, cwd, { onMachine: true });
  const found = new Map<string, Finding>();
  const add = (finding: Finding) => found.set(`${finding.rule} ${finding.says}`, finding);
  let isPlain = unreadable === undefined;
  for (const invocation of invocations.flatMap(fromEveryFolder)) {
    for (const rule of await rulesFor(invocation, cwd, workspace)) {
      add({ rule, says: RULES[rule].says });
      isPlain &&= !NEVER_KEPT.has(rule) && grantFor(rule, invocation, cwd) !== undefined;
    }
    for (const finding of reach ? await reachingProduction(invocation, reach) : []) {
      add(finding);
      isPlain = false;
    }
  }
  if (unreadable !== undefined && RISKY_WORD.test(command)) {
    add({ rule: "unreadable", says: unreadableSays(unreadable) });
  }
  const covers = `${command.replaceAll("\n", "↵")} on ${machineName(machine)}`;
  const grant = isPlain ? { key: onThatMachine(machine, command), covers } : undefined;
  return { findings: [...found.values()].map((finding) => ({ ...finding, ...(grant && { grant }) })), creates: [] };
}

const free: Judged = { findings: [], creates: [] };

const asksToWrite = (key: string, covers: string): Judged => ({
  findings: [{ rule: "outside", says: RULES.outside.says, grant: { key, covers } }],
  creates: [],
});

async function ofFile(name: string, path: string, { machine, workspace }: OnMachine): Promise<Judged> {
  const on = machineName(machine);
  const [found] = (await workspace?.look([workspace.place(path)])) ?? [];
  if (workspace && found) {
    if (isThereIn(found, workspace) || isScratchThere(found.path, { onMachine: true })) return free;
    const folder = posix.dirname(found.path);
    return asksToWrite(onThatMachine(machine, "outside", name, folder), `${name} in ${folder} on ${on}`);
  }
  if (isScratchThere(posix.normalize(path), { onMachine: true })) return free;
  return asksToWrite(onThatMachine(machine, name, path), `${name} ${path} on ${on}`);
}

export async function judgeOnMachine({ name, arguments: args }: ToolUse, place: OnMachine): Promise<Judged> {
  if (name === "bash") return ofCommand(String(args.command ?? ""), place);
  return ofFile(name, String(args.path ?? ""), place);
}
