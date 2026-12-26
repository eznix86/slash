import { resolve } from "node:path";
import { valuedBy } from "~/agent/risk/flags.ts";
import type { Invocation } from "~/agent/risk/invocations.ts";
import { gitLines, isEitherWay, matched, type Target, targetOf, targetsOf } from "~/agent/risk/place.ts";
import type { Word } from "~/agent/risk/shell.ts";
import { afterFlags, has, hasLetter, operands, separated, texts, valueOf } from "~/agent/risk/words.ts";

function gitCalls({ program, args, cwd, variables, onMachine }: Invocation) {
  if (program !== "git") return [];
  const at = afterFlags(args, valuedBy(program));
  const [moved] = valueOf(args.slice(0, at), "-C");
  const into = !moved
    ? []
    : isEitherWay(moved, variables)
      ? targetsOf(moved, cwd, variables)
      : [targetOf(moved, cwd, variables)];
  const folders = moved ? into.map((target) => (target.kind === "path" ? target.path : undefined)) : [cwd];
  const call = { verb: args[at]?.text ?? "", rest: args.slice(at + 1) };
  return folders.map((folder) => ({ ...call, cwd: onMachine ? undefined : folder }));
}

export function pushes(invocation: Invocation) {
  const [git] = gitCalls(invocation);
  return git?.verb === "push" && !has(git.rest, "--dry-run", "-n");
}

const isPathIn = (cwd: string | undefined, word: Word) => {
  const target: Target = targetOf(word, cwd, new Map());
  return target.kind === "path" && matched(target.path).length > 0;
};

const NOT_FROM_THE_INDEX =
  /^(--(source|staged|pathspec-from-file|ours|theirs|merge|conflict|patch)(=|$)|-[A-Za-z]*[sSmp])/;

async function isUnchanged(paths: Word[], cwd: string | undefined, moved: ReadonlySet<string>) {
  if (cwd === undefined || paths.some((word) => word.isDynamic)) return false;
  if (paths.some((word) => moved.has(resolve(cwd, word.text)))) return false;
  const differs = ["diff", "--quiet", "--no-ext-diff", "--diff-filter=d", "--", ...texts(paths)];
  return (await gitLines(cwd, differs)) !== undefined;
}

export async function discards(invocation: Invocation) {
  for (const git of gitCalls(invocation)) if (await discardsIn(git, invocation)) return true;
  return false;
}

async function discardsIn({ verb, rest, cwd }: ReturnType<typeof gitCalls>[number], invocation: Invocation) {
  if (verb === "reset") return has(rest, "--hard", "--merge", "--keep");
  if (verb === "clean") return !has(rest, "--dry-run") && !hasLetter(rest, "n");
  if (verb === "rm") return has(rest, "--force") || hasLetter(rest, "f");
  const isFromTheIndex = !rest.some((word) => NOT_FROM_THE_INDEX.test(word.text));
  if (verb === "restore") {
    if (has(rest, "--staged", "-S") && !has(rest, "--worktree", "-W")) return false;
    const paths = separated(rest) ?? operands(rest);
    return !(isFromTheIndex && (await isUnchanged(paths, cwd, invocation.moved)));
  }
  if (verb !== "checkout" && verb !== "switch") return false;
  if (has(rest, "--force", "--discard-changes") || hasLetter(rest, "f")) return true;
  if (verb === "switch" || has(rest, "-b", "-B", "--orphan")) return false;
  if (has(rest, "--pathspec-from-file")) return true;
  const named = operands(rest);
  const afterDashes = separated(rest);
  const isPath = (word: Word) => word.text === "." || invocation.onMachine || isPathIn(cwd, word);
  const paths = afterDashes ?? named.filter(isPath);
  if (paths.length === 0) return false;
  const namesNoSource = named.length === paths.length;
  return !(isFromTheIndex && namesNoSource && (await isUnchanged(paths, cwd, invocation.moved)));
}

export function rewrites(invocation: Invocation) {
  const [git] = gitCalls(invocation);
  if (!git) return false;
  const { verb, rest, cwd } = git;
  const [first] = operands(rest);
  const isForced = has(rest, "--force") || hasLetter(rest, "f");
  switch (verb) {
    case "branch":
      return isForced || hasLetter(rest, "D");
    case "tag":
      return isForced || has(rest, "--delete") || hasLetter(rest, "d");
    case "checkout":
      return has(rest, "-B");
    case "switch":
      return has(rest, "-C", "--force-create");
    case "rebase":
      return !has(rest, "--abort", "--continue", "--skip", "--quit");
    case "commit":
      return has(rest, "--amend");
    case "reset": {
      if (!first || separated(rest)?.length === rest.length - 1) return false;
      return first.text !== "HEAD" && first.text !== "@" && (invocation.onMachine || !isPathIn(cwd, first));
    }
    case "filter-branch":
    case "filter-repo":
      return true;
    case "reflog":
      return first?.text === "expire" || first?.text === "delete";
    case "update-ref":
      return has(rest, "-d");
    case "stash":
      return first?.text === "drop" || first?.text === "clear";
    case "worktree":
      return first?.text === "remove" && isForced;
    default:
      return false;
  }
}
