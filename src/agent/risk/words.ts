import { basename } from "node:path";
import type { Word } from "~/agent/risk/shell.ts";

export const literal = (text: string): Word => ({ text, isDynamic: false, isPattern: false, inner: [] });

export const texts = (words: Word[]) => words.map((word) => word.text);

export const operands = (args: Word[]) => args.filter((word) => !word.text.startsWith("-"));

export const has = (args: Word[], ...flags: string[]) => args.some((word) => flags.includes(word.text));

export const hasLetter = (args: Word[], letter: string) =>
  args.some((word) => /^-[A-Za-z]+$/.test(word.text) && word.text.includes(letter));

export const valueOf = (args: Word[], ...flags: string[]) =>
  args.flatMap((word, at) => {
    const [flag, joined] = word.text.split(/=(.*)/s);
    if (!flags.includes(flag!)) return [];
    return joined !== undefined ? [{ ...word, text: joined }] : args[at + 1] ? [args[at + 1]!] : [];
  });

export const afterCluster = (args: Word[], letter: string) => {
  const cluster = new RegExp(`^-[A-Za-z]+${letter}$`);
  return args.filter((_, at) => cluster.test(args[at - 1]?.text ?? ""));
};

export function afterFlags(words: Word[], valued: ReadonlySet<string>) {
  let at = 0;
  while (words[at]?.text.startsWith("-") && words[at]!.text !== "--") at += valued.has(words[at]!.text) ? 2 : 1;
  return at;
}

export const separated = (args: Word[]) => {
  const at = args.findIndex((word) => word.text === "--");
  return at < 0 ? undefined : args.slice(at + 1);
};

export const REMOVERS = new Set(["rm", "unlink", "shred", "trash", "rimraf", "del", "del-cli", "trash-cli", "rm-cli"]);

export function findRoots(args: Word[]) {
  let from = 0;
  while (/^-([HLPD]|O\d)$/.test(args[from]?.text ?? "")) from += args[from]!.text === "-D" ? 2 : 1;
  const rest = args.slice(from);
  const end = rest.findIndex((word) => /^[-!(]/.test(word.text));
  const roots = end < 0 ? rest : rest.slice(0, end);
  return roots.length > 0 ? roots : [literal(".")];
}

export const programOf = (word: Word | undefined) => (word ? basename(word.text) : "");

const EXPANSION = /\$\{([A-Za-z_]\w*)\}|\$([A-Za-z_]\w*)/g;

const UNSPLITTABLE: Word = { ...literal("$?"), isDynamic: true };

export function splitWord(word: Word, variables: ReadonlyMap<string, Word>): Word[] {
  if (!word.isSplit) return [word];
  const plain = (name: string) => {
    const value = variables.get(name);
    return value && !value.isDynamic ? value.text : undefined;
  };
  const names = [...word.text.matchAll(/\$\{?([A-Za-z_]\w*)/g)].map((found) => found[1]!);
  if (variables.has("IFS") && names.some((name) => variables.has(name))) return [UNSPLITTABLE, word];
  if (!names.some((name) => /\s/.test(plain(name) ?? ""))) return [word];
  const filled = word.text.replace(EXPANSION, (written, braced, bare) => plain(braced ?? bare) ?? written);
  if (filled.includes("$")) return [UNSPLITTABLE, word];
  return filled
    .split(/\s+/)
    .filter(Boolean)
    .map((text) => ({ ...literal(text), isPattern: /[*?[]/.test(text) }));
}
