import { lstatSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import type { Invocation } from "~/agent/risk/invocations.ts";
import { followed, gitLines, isUnder, matched, placesOf } from "~/agent/risk/place.ts";
import type { Word } from "~/agent/risk/shell.ts";
import { findRoots, literal, operands, valueOf } from "~/agent/risk/words.ts";
import { filesBelow, NOTHING_IGNORED } from "~/agent/subagents/search-files.ts";
import { ignoresAbove } from "~/agent/subagents/search-ignores.ts";
import { homeDirectory } from "~/config/home.ts";

const PRIVATE_PLACES = [
  ".ssh",
  ".aws",
  ".kube",
  ".netrc",
  ".git-credentials",
  ".npmrc",
  ".pgpass",
  ".gnupg",
  ".azure",
  ".docker/config.json",
  ".config/gh/hosts.yml",
  ".config/gcloud",
];
const OPEN_IN_SSH = /^(config|known_hosts(\.old)?|authorized_keys|.*\.pub)$/;
const PRIVATE_NAME = /^(id_[\w-]+|.+\.(pem|key|p12|pfx))$/;
const ENV_FILE = /^(\.env(\..+)?|.+\.env)$/;
const SAMPLE = /\.(example|sample|template|dist)$/;
const HOLDS_A_VALUE = /^[ \t]*(export[ \t]+)?[A-Za-z_][\w.]*[ \t]*=[ \t]*(?!["']{2}|#)\S/m;
const LARGEST_ENV = 1_000_000;
const MOST_SEARCHED = 20_000;

const isEnvName = (name: string) => ENV_FILE.test(name) && !SAMPLE.test(name);

const isKeptPrivate = (name: string) => isEnvName(name) || PRIVATE_NAME.test(name);

export function namesPrivate(path: string) {
  const name = basename(path);
  if (name.endsWith(".pub")) return false;
  if (isKeptPrivate(name) || path.endsWith(".slash/auth.json")) return true;
  const whole = `/${path}/`;
  const isHeld = PRIVATE_PLACES.some((place) => whole.includes(`/${place}/`));
  return isHeld && !(OPEN_IN_SSH.test(name) && whole.includes("/.ssh/"));
}

function holdsValues(path: string) {
  try {
    const found = statSync(path);
    if (!found.isFile()) return false;
    return found.size > LARGEST_ENV || HOLDS_A_VALUE.test(readFileSync(path, "utf8"));
  } catch {
    return false;
  }
}

function isSecretHere(path: string) {
  const name = basename(path);
  if (name.endsWith(".pub")) return false;
  if (ENV_FILE.test(name)) return !SAMPLE.test(name) && holdsValues(path);
  if (PRIVATE_NAME.test(name) || path === join(followed(homeDirectory()), "auth.json")) return true;
  const homes = [homedir(), followed(homedir())];
  const isHeld = homes.some((home) => PRIVATE_PLACES.some((place) => isUnder(path, join(home, place))));
  const isOpen = OPEN_IN_SSH.test(name) && homes.some((home) => isUnder(path, join(home, ".ssh")));
  return isHeld && !isOpen;
}

async function isCommitted(path: string) {
  const folder = dirname(path);
  const found = await gitLines(folder, ["ls-tree", "-z", "--name-only", "HEAD", "--", basename(path)]).catch(
    () => undefined,
  );
  return (found?.length ?? 0) > 0;
}

export async function isPrivate(path: string) {
  if (!isSecretHere(path)) return false;
  return !(ENV_FILE.test(basename(path)) && (await isCommitted(path)));
}

export async function isShown(path: string) {
  return (await isPrivate(path)) || (await isPrivate(followed(path)));
}

type Searched = { isHiddenRead: boolean; isIgnoredRead: boolean; isWanted?: (file: string) => boolean };

export async function holdsPrivate(folder: string, { isHiddenRead, isIgnoredRead, isWanted }: Searched) {
  const above = isIgnoredRead ? NOTHING_IGNORED : await ignoresAbove(folder);
  let count = 0;
  for await (const file of filesBelow(folder, above)) {
    if (++count > MOST_SEARCHED) return true;
    const below = relative(folder, file);
    const isSkipped = !isHiddenRead && below.split("/").some((part) => part.startsWith("."));
    if (!isSkipped && (isWanted?.(below) ?? true) && (await isPrivate(file))) return true;
  }
  return false;
}

const SHOWS =
  /^(cat|head|tail|e?grep|fgrep|rg|less|more|bat|cut|sed|g?awk|xxd|od|hexdump|strings|base64|jq|yq|sort|uniq|diff|cmp|nl|tac|paste|cp|rsync|scp|tar|zip|gzip|dd|curl|wget|openssl|gpg)$/;
const PATTERN_FIRST = /^(e?grep|fgrep|rg|sed|g?awk|jq|yq)$/;
const COPIES = /^(cp|rsync|scp)$/;
const GIT_SHOWS = /^(show|diff|cat-file|blame|grep)$/;
const SEARCHERS = /^(e?grep|fgrep|rg)$/;
const NAMES_ONLY = /^(-[a-zA-Z]*[lLqc][a-zA-Z]*|--(files|files-with-matches|files-without-match|count|quiet))$/;

const unprefixed = (word: Word) => ({ ...word, text: word.text.replace(/^([\w-]*=)?@|^if=|^-[dFT]@?(?=[~/.])/, "") });

const isPatternNamed = (args: Word[]) =>
  args.some((word) => /^(-[a-zA-Z]*[ef]|--(regexp|file|expression)(=.*)?)$/.test(word.text));

function isDuplicate({ program, args, cwd, isRemote }: Invocation) {
  const plain = operands(args);
  const into = plain.at(-1)?.text;
  if (program !== "cp" || isRemote || cwd === undefined || plain.length !== 2 || into === undefined) return false;
  const [target] = placesOf([literal(into)], { cwd, variables: new Map() });
  if (!target || !isUnder(followed(target.path), followed(cwd))) return false;
  const isFolder = lstatSync(target.path, { throwIfNoEntry: false })?.isDirectory() === true;
  return isKeptPrivate(basename(isFolder ? plain[0]!.text : target.path));
}

function namedToShow(invocation: Invocation) {
  const { program, args } = invocation;
  const named = operands(args);
  if (program === "git") {
    if (!GIT_SHOWS.test(named[0]?.text ?? "")) return [];
    return named.slice(1).map((word) => ({ ...word, text: word.text.replace(/^[^/]*:/, "") }));
  }
  if (!SHOWS.test(program) || isDuplicate(invocation)) return [];
  if (PATTERN_FIRST.test(program) && !isPatternNamed(args)) return named.slice(1);
  if (COPIES.test(program)) return named.slice(0, -1);
  return args.map(unprefixed).filter((word) => !word.text.startsWith("-"));
}

function searchOf({ program, args }: Invocation): Searched | undefined {
  const texts = args.map((word) => word.text);
  if (!SEARCHERS.test(program) || texts.some((text) => NAMES_ONLY.test(text))) return undefined;
  const has = (pattern: RegExp) => texts.some((text) => pattern.test(text));
  if (program !== "rg") {
    const isRecursive = has(/^(-[a-zA-Z]*[rR][a-zA-Z]*|--(dereference-)?recursive|--directories=recurse)$/);
    if (!isRecursive) return undefined;
    const excluded = valueOf(args, "--exclude", "--exclude-dir").map((word) => new Bun.Glob(word.text));
    const included = valueOf(args, "--include").map((word) => new Bun.Glob(word.text));
    const isWanted = (file: string) =>
      !excluded.some((glob) => file.split("/").some((part) => glob.match(part))) &&
      (included.length === 0 || included.some((glob) => glob.match(basename(file))));
    return { isHiddenRead: true, isIgnoredRead: true, isWanted };
  }
  const unrestricted =
    texts
      .filter((text) => /^-[a-zA-Z.]*u/.test(text))
      .join("")
      .split("u").length - 1;
  const isHiddenRead = unrestricted > 1 || has(/^(--hidden|-[a-zA-Z]*\.[a-zA-Z.]*)$/);
  const isIgnoredRead = unrestricted > 0 || has(/^--no-ignore/);
  return isHiddenRead || isIgnoredRead ? { isHiddenRead, isIgnoredRead } : undefined;
}

const EXEC = /^-(exec|execdir|ok|okdir)$/;
const RUNS_ANYTHING = /^(ba|z|da|k)?sh$/;

function printsContent(words: Word[]) {
  const texts = words.map((word) => word.text);
  const at = texts.findIndex((text) => SHOWS.test(basename(text)) || RUNS_ANYTHING.test(basename(text)));
  if (at < 0) return false;
  const program = basename(texts[at]!);
  const flags = texts.slice(at + 1);
  if (program === "sed" && flags.some((flag) => /^(-[a-zA-Z]*i|--in-place)/.test(flag))) return false;
  return !(SEARCHERS.test(program) && flags.some((flag) => NAMES_ONLY.test(flag)));
}

function found(words: Word[]) {
  const texts = words.map((word) => word.text);
  const isEither = texts.some((text) => /^(-o|-or)$/.test(text));
  const isNamed = (at: number) => /^-i?name$/.test(texts[at - 1] ?? "") && !/^(-not|!)$/.test(texts[at - 2] ?? "");
  const names = isEither ? [] : texts.filter((_, at) => isNamed(at));
  const globs = names.map((name) => new Bun.Glob(name));
  const isWanted = (file: string) => globs.every((glob) => glob.match(basename(file)));
  return { roots: findRoots(words), search: { isHiddenRead: true, isIgnoredRead: true, isWanted } };
}

function executes({ program, args }: Invocation) {
  if (program !== "find") return undefined;
  const isShowing = args.some((word, at) => {
    if (!EXEC.test(word.text)) return false;
    const end = args.findIndex((one, index) => index > at && (one.text === ";" || one.text === "+"));
    const run = args.slice(at + 1, end < 0 ? undefined : end);
    return run.some((one) => one.text.includes("{}")) && printsContent(run);
  });
  return isShowing ? found(args) : undefined;
}

function fedBy({ upstream }: Invocation) {
  const [[program = "", ...rest] = []] = upstream;
  const words = rest.map(literal);
  if (program === "find") return found(words);
  const isTracked = program === "git" && rest[0] === "ls-files" && !rest.some((one) => /^(-o|--others)$/.test(one));
  const narrowed = program === "rg" ? { isHiddenRead: false, isIgnoredRead: false } : undefined;
  const search = narrowed ?? { isHiddenRead: true, isIgnoredRead: !isTracked };
  return { roots: [literal(".")], search };
}

function handed(invocation: Invocation) {
  const { program, args, line } = invocation;
  const isFed = line.some((word) => basename(word.text) === "xargs");
  if (!isFed || !printsContent([literal(program), ...args])) return undefined;
  return fedBy(invocation);
}

async function readsUnnamed(invocation: Invocation) {
  const unnamed = executes(invocation) ?? handed(invocation);
  if (!unnamed) return false;
  const places = placesOf(unnamed.roots, invocation);
  for (const root of places.flatMap(({ path }) => matched(path))) {
    const isFolder = statSync(root, { throwIfNoEntry: false })?.isDirectory() === true;
    if (isFolder ? await holdsPrivate(root, unnamed.search) : await isShown(root)) return true;
  }
  if (!handed(invocation)) return false;
  const said = invocation.upstream.flatMap((command) => command.slice(1)).map(literal);
  for (const { path } of placesOf(said, invocation)) if (await isShown(path)) return true;
  return false;
}

async function searchesPrivate(invocation: Invocation) {
  const search = searchOf(invocation);
  if (!search) return false;
  const named = operands(invocation.args);
  const paths = isPatternNamed(invocation.args) ? named : named.slice(1);
  const places = placesOf(paths.length > 0 ? paths : [literal(".")], invocation);
  for (const folder of places.flatMap(({ path }) => matched(path))) {
    if (statSync(folder, { throwIfNoEntry: false })?.isDirectory() && (await holdsPrivate(folder, search))) return true;
  }
  return false;
}

export async function showsPrivate(invocation: Invocation) {
  const words = [...namedToShow(invocation), ...invocation.reads];
  if (invocation.isRemote) return words.some((word) => namesPrivate(word.text));
  for (const { path } of placesOf(words, invocation)) {
    for (const one of [path, ...matched(path)]) if (await isShown(one)) return true;
  }
  return (await searchesPrivate(invocation)) || readsUnnamed(invocation);
}
