import { isRegeneratedName } from "~/support/regenerated.ts";
import { basename } from "node:path";
import { valuedBy } from "~/agent/risk/flags.ts";
import type { Invocation } from "~/agent/risk/invocations.ts";
import { followed, type Folders, isFreeRemotely, isInside, loses, mayVanish, targetsOf } from "~/agent/risk/place.ts";
import type { Word } from "~/agent/risk/shell.ts";
import {
  afterFlags,
  findRoots,
  has,
  hasLetter,
  operands,
  REMOVERS,
  separated,
  texts,
  valueOf,
} from "~/agent/risk/words.ts";

async function anyLost(words: Word[], invocation: Invocation, folders: Folders) {
  const { cwd, variables, isRemote, moved } = invocation;
  if (isRemote) return words.some((word) => !isFreeRemotely(word, invocation));
  const targets = words.flatMap((word) => targetsOf(word, cwd, variables));
  const isMovedHere = targets.some((target) => target.kind === "path" && moved.has(target.path));
  return isMovedHere || loses(targets, folders);
}

const FORMATTERS = /^mkfs(\.\w+)?$/;
const JUNK_PATTERN = /^\*\.(pyc|pyo|orig|rej)$/;

const isRemovingExec = (word: Word, before: Word | undefined) =>
  REMOVERS.has(basename(word.text)) && ["-exec", "-execdir", "-ok"].includes(before?.text ?? "");

async function findDeletes(invocation: Invocation, folders: Folders) {
  const { args, cwd, variables, isRemote } = invocation;
  const removes = args.some((word, at) => isRemovingExec(word, args[at - 1]));
  if (!has(args, "-delete") && !removes) return false;
  if (!removes && has(args, "-empty") && valueOf(args, "-type")[0]?.text === "d") return false;
  const roots = findRoots(args);
  const names = args.flatMap((word, at) => (/^-i?name$/.test(args[at - 1]?.text ?? "") ? [word.text] : []));
  const isJunk =
    names.length > 0 &&
    !has(args, "-o", "-or", "!", "-not") &&
    names.every((name) => JUNK_PATTERN.test(name) || isRegeneratedName(name));
  if (roots.some((root) => mayVanish(root, variables))) return true;
  const isHere = roots
    .flatMap((root) => targetsOf(root, cwd, variables))
    .every(
      (target) => target.kind === "scratch" || (target.kind === "path" && isInside(followed(target.path), folders)),
    );
  if (isJunk && isHere && !isRemote) return false;
  return anyLost(roots, invocation, folders);
}

const CONTAINER_WIPES = /^(system prune|volume (rm|remove|prune)|container prune|compose down .*(-v|--volumes))\b/;

const DELETING_CODE =
  /\b(shutil\.rmtree|os\.(remove|unlink|rmdir|removedirs)|rm(dir)?(Sync)?\(|unlink(Sync)?\b|rmdir\b\s*[("'$]|FileUtils\.(rm|remove)\w*|(File|Dir)\.(delete|unlink)\b)/;

const INLINE = /^(python[\d.]*|node|bun|deno|ruby|perl|php)$/;

function codeOf({ program, args, inputs }: Invocation) {
  if (!INLINE.test(program)) return "";
  const flagged = args.flatMap((word, at) =>
    /^(-[A-Za-z]*[ceEr]|--eval|--print)$/.test(word.text) ? [args[at + 1]?.text ?? ""] : [],
  );
  const isFedByText = operands(args).length === 0;
  return [...flagged, ...(isFedByText ? inputs : [])].join("\n");
}

export async function deletions(invocation: Invocation, folders: Folders) {
  const { program, args, isRemote, cwd, variables } = invocation;
  if (FORMATTERS.test(program)) return true;
  if (program === "diskutil") return args.slice(0, 2).some((word) => /^(secure)?erase/i.test(word.text));
  if (program === "crontab") return hasLetter(args, "r");
  if (REMOVERS.has(program)) return anyLost(separated(args) ?? operands(args), invocation, folders);
  if (program === "shx" && args[0]?.text === "rm") return anyLost(operands(args.slice(1)), invocation, folders);
  if (program === "find") return findDeletes(invocation, folders);
  if (program === "docker" || program === "podman" || program === "docker-compose") {
    const words = texts(args.slice(afterFlags(args, valuedBy(program))));
    const line = [...(program === "docker-compose" ? ["compose"] : []), ...words].join(" ");
    return CONTAINER_WIPES.test(line.replace(/^compose (-\S+ \S+ )*/, "compose "));
  }
  if (program === "rsync" && args.some((word) => /^--del/.test(word.text))) {
    if (has(args, "--dry-run") || hasLetter(args, "n")) return false;
    const into = operands(args).at(-1);
    if (!into) return false;
    if (isRemote || /^[\w.@-]+:/.test(into.text)) return true;
    return mayVanish(into, variables) || loses(targetsOf(into, cwd, variables), folders);
  }
  return DELETING_CODE.test(codeOf(invocation));
}
