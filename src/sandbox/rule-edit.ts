import { mkdir, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { shownPath } from "~/config/home.ts";
import { type ListName, type OwnRules, readOwnRules, wrongRules } from "~/sandbox/own-rules.ts";
import { realest } from "~/sandbox/rule-files.ts";
import { readIfPresent, replaceFile } from "~/support/files.ts";
import { waitForLock } from "~/support/lock.ts";

const TOKENS = /"(?:\\.|[^"\\])*"|[{}[\]:,]/g;

const GROUP_OF = { allow: "sites", deny: "sites", write: "files", hide: "files" } as const satisfies Record<
  ListName,
  string
>;

type Token = { text: string; from: number; to: number };

type Item = { key?: string; from: number; to: number; node?: Node };

type Node = { open: number; close: number; items: Item[] };

function nodeAt(tokens: Token[], at: number): { node: Node; next: number } {
  const open = tokens[at]!;
  const items: Item[] = [];
  let next = at + 1;
  while (!"}]".includes(tokens[next]!.text)) {
    if (tokens[next]!.text === ",") next++;
    const first = tokens[next]!;
    const key = open.text === "{" ? (JSON.parse(first.text) as string) : undefined;
    if (key !== undefined) next += 2;
    const value = tokens[next]!;
    const inner = "{[".includes(value.text) ? nodeAt(tokens, next) : undefined;
    next = inner?.next ?? next + 1;
    items.push({ key, from: first.from, to: tokens[next - 1]!.to, node: inner?.node });
  }
  return { node: { open: open.from, close: tokens[next]!.from, items }, next: next + 1 };
}

function rootOf(text: string) {
  const tokens = [...text.matchAll(TOKENS)].map(({ 0: found, index }) => ({
    text: found,
    from: index,
    to: index + found.length,
  }));
  return nodeAt(tokens, 0).node;
}

const member = (node: Node, key: string) => node.items.find((item) => item.key === key)?.node;

function appended(text: string, { open, close, items }: Node, added: string) {
  const last = items.at(-1);
  if (!last) return `${text.slice(0, open + 1)}${added}${text.slice(close)}`;
  const before = text.slice(0, last.from);
  const gap = /\s*$/.exec(before)![0];
  return `${text.slice(0, last.to)},${gap || " "}${added}${text.slice(last.to)}`;
}

function without(text: string, { open, close, items }: Node, at: number) {
  if (items.length === 1) return `${text.slice(0, open + 1)}${text.slice(close)}`;
  const isLast = at === items.length - 1;
  const from = isLast ? items[at - 1]!.to : items[at]!.from;
  const to = isLast ? items[at]!.to : items[at + 1]!.from;
  return `${text.slice(0, from)}${text.slice(to)}`;
}

function withRule(text: string | undefined, list: ListName, written: string) {
  const group = GROUP_OF[list];
  const value = JSON.stringify(written);
  if (text === undefined || /^\s*\{\s*\}\s*$/.test(text)) {
    return `${JSON.stringify({ [group]: { [list]: [written] } }, null, 2)}\n`;
  }
  const root = rootOf(text);
  const known = member(root, group);
  if (!known) return appended(text, root, `"${group}": { "${list}": [${value}] }`);
  const found = member(known, list);
  if (!found) return appended(text, known, `"${list}": [${value}]`);
  const isThere = found.items.some(({ from, to }) => JSON.parse(text.slice(from, to)) === written);
  return isThere ? text : appended(text, found, value);
}

function withoutRule(text: string, list: ListName, written: string): string {
  const known = member(rootOf(text), GROUP_OF[list]);
  const found = known && member(known, list);
  if (!found) return text;
  const at = found.items.findIndex(({ from, to }) => JSON.parse(text.slice(from, to)) === written);
  return at < 0 ? text : withoutRule(without(text, found, at), list, written);
}

export type RuleChange = { kind: "add" | "remove"; path: string; list: ListName; written: string };

function broken(rules: OwnRules) {
  if (rules.kind === "broken") throw new Error(rules.say);
}

async function edited({ kind, path, list, written }: RuleChange) {
  broken(await readOwnRules([path]));
  const before = await readIfPresent(path);
  if (kind === "remove" && before === undefined) return;
  const after = kind === "add" ? withRule(before, list, written) : withoutRule(before!, list, written);
  if (after === before) return;
  const wrong = wrongRules(after);
  if (wrong !== undefined) throw new Error(`${shownPath(path)} was not changed: ${wrong}`);
  const target = realest(path);
  await mkdir(dirname(target), { recursive: true, mode: 0o700 });
  const mode = before === undefined ? 0o600 : (await stat(target)).mode & 0o777;
  await replaceFile(target, after, { mode });
}

export async function changeRules(slashHome: string, changes: readonly RuleChange[]) {
  using _lock = await waitForLock(join(slashHome, "sandbox.lock"));
  for (const { path } of changes) broken(await readOwnRules([path]));
  for (const change of changes) await edited(change);
}
