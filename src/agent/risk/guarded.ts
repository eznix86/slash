import { join } from "node:path";
import type { Invocation } from "~/agent/risk/invocations.ts";
import { followed, type Folders, isSink, placesOf } from "~/agent/risk/place.ts";
import { afterFlags, operands, REMOVERS, texts } from "~/agent/risk/words.ts";
import { valuedBy } from "~/agent/risk/flags.ts";
import { writtenTo } from "~/agent/risk/written.ts";
import { homeDirectory } from "~/config/home.ts";
import { isWithin } from "~/support/within.ts";

const isGitPath = (path: string) => {
  const parts = path.split("/");
  const at = parts.indexOf(".git");
  return at >= 0 && parts.slice(at + 1).join("/") !== "info/exclude";
};

export const isOfGit = (path: string) => isGitPath(path) || isGitPath(followed(path));

export function isOfSlash(path: string, cwd: string) {
  const [placed, home, project] = [path, homeDirectory(), cwd].map((one) => followed(one));
  const isOwnCopy = project !== home && isWithin(project!, home!) && isWithin(placed!, project!);
  return isWithin(placed!, home!) && !isOwnCopy;
}

export const isOfInstructions = (path: string) => followed(path) === join(followed(homeDirectory()), "AGENTS.md");

const CONFIG_READS = /^(--(get|get-all|get-regexp|get-urlmatch|list)(=.*)?|-l)$/;
const CONFIG_CHANGES = /^(--(unset|unset-all|add|replace-all|remove-section|rename-section|edit)|-e)$/;
const CONFIG_VERBS = new Set(["set", "unset", "rename-section", "remove-section", "edit"]);
const CONFIG_FILE = /^(-f|--file|--blob)$/;
const RUNS_A_PROGRAM = new RegExp(
  "^(core\\.(hookspath|fsmonitor|pager|editor|sshcommand|askpass|gitproxy|alternaterefscommand)" +
    "|diff\\.external|diff\\..+\\.(textconv|command)|.+\\.textconv|filter\\..+|alias\\..+|pager\\..+" +
    "|credential\\.(.+\\.)?helper|include\\.path|includeif\\..+\\.path|gpg\\.(.+\\.)?program" +
    "|merge\\..+\\.driver|(difftool|mergetool)\\..+\\.(cmd|path)|sequence\\.editor|browser\\..+\\.cmd" +
    "|uploadpack\\.packobjectshook|remote\\..+\\.(uploadpack|receivepack)|init\\.templatedir)$",
  "i",
);

function configChange({ program, args }: Invocation) {
  if (program !== "git") return undefined;
  const at = afterFlags(args, valuedBy(program));
  const rest = texts(args.slice(at + 1));
  if (args[at]?.text !== "config" || rest.some((text) => CONFIG_READS.test(text))) return undefined;
  const plain = rest.filter((text, index) => !text.startsWith("-") && !CONFIG_FILE.test(rest[index - 1] ?? ""));
  const verb = plain[0];
  if (verb === "get" || verb === "list") return undefined;
  const isVerb = verb !== undefined && CONFIG_VERBS.has(verb);
  const operandsLeft = isVerb ? plain.slice(1) : plain;
  const flagged = rest.filter((text) => CONFIG_CHANGES.test(text));
  if (!isVerb && flagged.length === 0 && operandsLeft.length < 2) return undefined;
  const isOpen = [verb, ...flagged].some((one) => /edit|section|^-e$/.test(one ?? ""));
  const isOutside = rest.some((text) => /^(--global|--system)$/.test(text));
  return { key: operandsLeft[0] ?? "", isOpen, isOutside };
}

function setForOneRun({ program, args }: Invocation) {
  if (program !== "git") return [];
  const before = args.slice(0, afterFlags(args, valuedBy(program)));
  return before.flatMap((word, at) => {
    const joined = /^--config-env=(.*)$/s.exec(word.text)?.[1];
    if (joined !== undefined) return [{ ...word, text: joined }];
    return /^(-c|--config-env)$/.test(before[at - 1]?.text ?? "") ? [word] : [];
  });
}

export function setsGitProgram(invocation: Invocation) {
  const isSetForOneRun = setForOneRun(invocation).some((word) => {
    const [key = ""] = word.text.split("=");
    return RUNS_A_PROGRAM.test(key) || (word.isDynamic && key.includes("$"));
  });
  if (isSetForOneRun) return true;
  const change = configChange(invocation);
  return Boolean(change && (change.isOpen || RUNS_A_PROGRAM.test(change.key)));
}

function changedWords(invocation: Invocation) {
  const { program, args } = invocation;
  const removed = REMOVERS.has(program) ? operands(args) : [];
  return [...writtenTo(invocation), ...removed];
}

const placed = (invocation: Invocation) =>
  placesOf(changedWords(invocation), invocation)
    .map((target) => target.path)
    .filter((path) => !isSink(path));

export function writesGit(invocation: Invocation) {
  const written = changedWords(invocation).some((word) => isGitPath(word.text));
  if (invocation.isRemote) return written;
  return written || placed(invocation).some(isOfGit);
}

export const writesSlash = (invocation: Invocation, { cwd }: Folders) =>
  !invocation.isRemote && placed(invocation).some((path) => isOfSlash(path, cwd));
