import { existsSync, lstatSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { containersStartedBy } from "~/agent/risk/containers.ts";
import type { Finding, Judged, Place, ToolUse } from "~/agent/risk/finding.ts";
import { type Grant, grantFor } from "~/agent/risk/grant.ts";
import { isOfGit, isOfInstructions, isOfSlash } from "~/agent/risk/guarded.ts";
import { fromEveryFolder, type Invocation, readInvocations } from "~/agent/risk/invocations.ts";
import { judgeOnMachine, reachingProduction } from "~/agent/risk/machines.ts";
import { replacedPaths } from "~/agent/risk/overwrites.ts";
import { holdsPrivate, isShown, namesPrivate } from "~/agent/risk/secrets.ts";
import { startsSlash } from "~/agent/risk/self.ts";
import {
  type At,
  areBroughtBack,
  followed,
  type Folders,
  isEitherWay,
  isInside,
  isSink,
  placesOf,
  toolPath,
} from "~/agent/risk/place.ts";
import { foldersOutside } from "~/agent/risk/outside.ts";
import { brokenReading, NEVER_KEPT, RISKY_WORD, type Rule, RULES, unreadableSays } from "~/agent/risk/rules.ts";
import type { Word } from "~/agent/risk/shell.ts";
import { operands } from "~/agent/risk/words.ts";
import { copyOf, replacedBy } from "~/agent/risk/written.ts";
import { underHome } from "~/config/home.ts";

const folderGrant = (program: string, folder: string): Grant => ({
  key: JSON.stringify(["outside", program, folder]),
  covers: `${program === "any" ? "any change" : program} in ${folder}`,
});

async function firstMatching(invocations: Invocation[], matches: Rule["matches"], folders: Folders) {
  for (const invocation of invocations) if (await matches(invocation, folders)) return invocation;
  return undefined;
}

async function ofInvocation(read: Invocation, folders: Folders) {
  const found: Finding[] = [];
  const ways = fromEveryFolder(read);
  for (const [rule, { says, matches }] of Object.entries(RULES) as [keyof typeof RULES, Rule][]) {
    const invocation = await firstMatching(ways, matches, folders);
    if (!invocation) continue;
    const { cwd } = invocation;
    const elsewhere = cwd === undefined || cwd === folders.cwd ? {} : { folder: underHome(cwd) };
    const outside = rule === "outside" && folders.isGlobal ? foldersOutside(invocation, folders) : [];
    const grant = NEVER_KEPT.has(rule) ? undefined : grantFor(rule, invocation, folders.cwd);
    const grants = outside.length > 0 ? outside.map((folder) => folderGrant("any", folder)) : [grant];
    found.push(...grants.map((one) => ({ rule, says, ...(one ? { grant: one } : {}), ...elsewhere })));
  }
  return found;
}

function createdBy(invocation: Invocation) {
  const { program, args, outputs, isRemote, alsoIn } = invocation;
  if (isRemote || alsoIn.length > 0) return [];
  const copy = program === "cp" ? copyOf(invocation) : undefined;
  const touched = program === "touch" ? operands(args) : [];
  const words = [...outputs, ...replacedBy(invocation), ...touched, ...(copy ? [copy.into] : [])];
  const pathsOf = (named: Word[]) => {
    const certain = named.filter((word) => !isEitherWay(word, invocation.variables));
    return placesOf(certain, invocation).map((target) => followed(target.path));
  };
  const into = copyOf(invocation)?.into;
  const isOpen = [...replacedBy(invocation), ...(into ? [into] : [])].some((word) =>
    isEitherWay(word, invocation.variables),
  );
  const replaced = isOpen ? [] : program === "mv" ? pathsOf(replacedBy(invocation)) : replacedPaths(invocation);
  return [
    ...containersStartedBy(invocation),
    ...pathsOf(words).filter((path) => !existsSync(path) && !isSink(path)),
    ...replaced.filter((path) => existsSync(path) && lstatSync(path).isFile()),
  ];
}

export async function judgeCommand(command: string, folders: Place, at?: At): Promise<Judged> {
  try {
    return await judgeRead(command, folders, at);
  } catch {
    return { findings: [brokenReading()], creates: [] };
  }
}

export function runsSlash(command: string, cwd: string) {
  try {
    return readInvocations(command, cwd).invocations.some(startsSlash);
  } catch {
    return false;
  }
}

async function judgeRead(command: string, folders: Place, at?: At): Promise<Judged> {
  const from = !at ? folders.cwd : at.kind === "known" ? at.folder : undefined;
  const isElsewhere = at?.kind === "elsewhere";
  const { invocations, unreadable } = readInvocations(command, from, { isElsewhere, isKeptShell: at !== undefined });
  const found = new Map<string, Finding>();
  for (const invocation of invocations) {
    for (const finding of await ofInvocation(invocation, folders)) {
      found.set(finding.grant?.key ?? JSON.stringify(finding), finding);
    }
    for (const finding of folders.reach ? await reachingProduction(invocation, folders.reach) : []) {
      found.set(finding.says, finding);
    }
  }
  if (unreadable !== undefined && RISKY_WORD.test(command)) {
    found.set("unreadable", { rule: "unreadable", says: unreadableSays(unreadable) });
  }
  const creates = from === undefined ? [] : [...new Set(invocations.flatMap(createdBy))];
  const findings = [...found.values()];
  return { findings: isElsewhere ? findings.map(({ grant: _here, ...finding }) => finding) : findings, creates };
}

const asksOfInstructions = (name: string): Judged => ({
  findings: [
    {
      rule: "outside",
      says: "changes your instructions for slash",
      grant: { key: JSON.stringify(["instructions", name]), covers: `${name} of your instructions for slash` },
    },
  ],
  creates: [],
});

const alwaysAsked = (rule: "secrets" | "gitInternals" | "slashFiles"): Judged => ({
  findings: [{ rule, says: RULES[rule].says }],
  creates: [],
});

type Reader = "read" | "grep";

const free: Judged = { findings: [], creates: [] };

async function readsPrivate(name: Reader, args: ToolUse["arguments"], { cwd, machine }: Place) {
  const named = String(args.path ?? ".").replace(/^@/, "");
  if (machine) return namesPrivate(named);
  const path = toolPath(named, cwd);
  if (await isShown(path)) return true;
  if (name !== "grep" || !statSync(path, { throwIfNoEntry: false })?.isDirectory()) return false;
  const glob = typeof args.glob === "string" ? args.glob : undefined;
  const matcher = glob === undefined ? undefined : new Bun.Glob(glob.includes("/") ? glob : `**/${glob}`);
  const isWanted = (file: string) => matcher?.match(file) ?? true;
  return holdsPrivate(path, { isHiddenRead: true, isIgnoredRead: false, isWanted });
}

async function ofReader(name: Reader, args: ToolUse["arguments"], place: Place) {
  return (await readsPrivate(name, args, place)) ? alwaysAsked("secrets") : free;
}

async function ofFile(name: string, path: string, folders: Folders): Promise<Judged> {
  const written = toolPath(path, folders.cwd);
  if (isOfGit(written)) return alwaysAsked("gitInternals");
  if (isOfInstructions(written)) return asksOfInstructions(name);
  if (isOfSlash(written, folders.cwd)) return alwaysAsked("slashFiles");
  const whole = followed(written);
  if (!isInside(whole, folders)) {
    const grant = folderGrant(folders.isGlobal ? "any" : name, underHome(dirname(whole)));
    return { findings: [{ rule: "outside", says: RULES.outside.says, grant }], creates: [] };
  }
  const isNew = !existsSync(whole);
  if (!isNew && !lstatSync(whole).isFile()) return { findings: [], creates: [] };
  const isKept = isNew || (await areBroughtBack([whole], folders));
  const isReplacing = name === "write";
  const findings: Finding[] = isReplacing && !isKept ? [{ rule: "overwrites", says: RULES.overwrites.says }] : [];
  return { findings, creates: isReplacing || (isKept && !isNew) ? [whole] : [] };
}

export async function judge(call: ToolUse, folders: Place): Promise<Judged> {
  const { machine } = folders;
  const { name, arguments: args } = call;
  const isWriting = name === "write" || name === "edit";
  if (
    machine &&
    isWriting &&
    String(args.path ?? "")
      .split("/")
      .includes(".git")
  )
    return alwaysAsked("gitInternals");
  if (name === "read" || name === "grep") return ofReader(name, args, folders);
  if (machine) return judgeOnMachine(call, { ...folders, machine });
  if (name === "bash") return judgeCommand(String(args.command ?? ""), folders);
  return ofFile(name, String(args.path ?? ""), folders);
}
