import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import type { Files } from "~/inspect/files.ts";
import { type Category, firstHit, found, hits, isDocument } from "~/inspect/patterns.ts";
import { entryFiles, type Quick } from "~/inspect/quick.ts";
import type { Subject } from "~/inspect/types.ts";

const ROOM = 400_000;
const NOTICED_ROOM = 120_000;
const CHANGED_ROOM = 160_000;
const OTHER_ROOM = 12_000;
const INSTALL_FILE = 60_000;
const ENTRY_FILE = 30_000;
const LONGEST_LINE = 4000;

export type Excerpts = { text: string; unshown: string[] };

type Range = { from: number; to: number };

function clip(line: string, at = 0) {
  if (line.length <= 600) return { text: line, from: 0, to: line.length };
  const start = Math.max(0, at - 200);
  return {
    text: `[${line.length} chars, from ${start}] ${line.slice(start, start + 600)}`,
    from: start,
    to: start + 600,
  };
}

function whole(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const half = Math.floor(limit / 2);
  return `${text.slice(0, half)}\n[... ${text.length - limit} chars left out ...]\n${text.slice(-half)}`;
}

function places(text: string) {
  const lines = text.split("\n");
  const starts = [0];
  for (const line of lines) starts.push(starts.at(-1)! + line.length + 1);
  const blocks: string[] = [];
  const ranges: Range[] = [];
  let last = -1;
  for (const [index, line] of lines.entries()) {
    if (blocks.length >= 6) break;
    if (index <= last) continue;
    const hit = firstHit(line);
    if (hit === undefined) continue;
    const from = Math.max(0, index - 3, last + 1);
    last = Math.min(lines.length - 1, index + 3);
    const shown = lines.slice(from, last + 1).map((one, i) => clip(one, from + i === index ? hit : 0));
    const isClipped = shown.some((one, i) => one.to - one.from < lines[from + i]!.length);
    if (isClipped)
      ranges.push(...shown.map((one, i) => ({ from: starts[from + i]! + one.from, to: starts[from + i]! + one.to })));
    else ranges.push({ from: starts[from]!, to: starts[last + 1]! });
    blocks.push(shown.map((one, i) => `${from + i + 1}: ${one.text}`).join("\n"));
  }
  return { body: blocks.join("\n...\n"), ranges };
}

function covers(ranges: Range[], text: string, categories: readonly Category[]) {
  for (const { at, length } of hits(text, categories)) {
    const isShown = ranges.some(({ from, to }) => at >= from && at + Math.min(length, 200) <= to);
    if (!isShown) return false;
  }
  return true;
}

async function patch(old: string, now: string, scratch: string) {
  const folder = await mkdtemp(join(scratch, "diff-"));
  await Bun.write(join(folder, "a"), old);
  await Bun.write(join(folder, "b"), now);
  const run = Bun.spawn(["diff", "-u", "a", "b"], { cwd: folder, stdout: "pipe", stderr: "ignore" });
  const output = await run.stdout.text();
  await rm(folder, { recursive: true, force: true });
  return output
    .split("\n")
    .slice(2)
    .map((line) => clip(line).text)
    .join("\n");
}

type Looked = { subject: Subject; files: Files; before: Files; quick: Quick };

export async function excerptsOf({ subject, files, before, quick }: Looked, scratch: string): Promise<Excerpts> {
  const omitted: string[] = [];
  const shown = new Set<string>();
  const read = new Set<string>();
  const ranges = new Map<string, Range[]>();
  let text = "";

  function add(title: string, body: string) {
    if (!body.trim()) return false;
    const piece = `\n=== ${title} ===\n${body}\n`;
    const isLeftOut = text.length + piece.length > ROOM - quick.facts.length - 4000;
    if (isLeftOut) omitted.push(title);
    else text += piece;
    return !isLeftOut;
  }

  function addFile(why: string, path: string, limit: number) {
    const source = files.get(path);
    if (!source || source.binary || shown.has(path)) return;
    const lines = source.text.split("\n");
    const isWhole = source.text.length <= limit && !lines.some((line) => line.length > LONGEST_LINE);
    if (isWhole) shown.add(path);
    const clipped = lines.map((line) => (line.length > LONGEST_LINE ? whole(line, LONGEST_LINE) : line)).join("\n");
    if (add(`${why}: ${path}`, whole(clipped, limit)) && isWhole) read.add(path);
  }

  function addPlaces(title: string, path: string) {
    const noticed = places(files.get(path)!.text);
    if (add(`${title}: ${path}`, noticed.body)) ranges.set(path, [...(ranges.get(path) ?? []), ...noticed.ranges]);
    return noticed.body.length;
  }

  let urgent = 0;
  for (const [path] of quick.places) {
    const source = files.get(path);
    if (!source) continue;
    const size = places(source.text).body.length;
    if ((urgent += size) > NOTICED_ROOM) break;
    addPlaces(`noticed by the quick check (${found(source.text).join(", ")})`, path);
  }
  for (const path of quick.install.files) addFile("runs on install", path, INSTALL_FILE);
  for (const path of entryFiles(subject, files)) addFile("entry file", path, ENTRY_FILE);

  const changes = quick.changes.toSorted(
    (a, b) =>
      b.added.length - a.added.length ||
      Number(isDocument(a.path)) - Number(isDocument(b.path)) ||
      (files.get(a.path)?.size ?? 0) - (files.get(b.path)?.size ?? 0),
  );
  let spent = 0;
  for (const { path } of changes) {
    const old = before.get(path);
    const now = files.get(path);
    if (old?.binary || now?.binary) continue;
    if (spent > CHANGED_ROOM) {
      omitted.push(`change to ${path}`);
      continue;
    }
    const body = whole(await patch(old?.text ?? "", now?.text ?? "", scratch), 12_000);
    spent += body.length;
    add(`change from previous version: ${path}${old ? "" : " (new file)"}${now ? "" : " (removed)"}`, body);
  }

  const sensitive = [...files]
    .filter(([path, source]) => !source.binary && !isDocument(path) && !shown.has(path))
    .map(([path, source]) => [path, found(source.text)] as const)
    .filter(([, list]) => list.some((category) => category !== "environment"))
    .sort(([, a], [, b]) => b.length - a.length);
  for (const [path, list] of sensitive) {
    addPlaces(`sensitive places (${list.join(", ")})`, path);
    if (files.get(path)!.text.length <= 2000) shown.add(path);
  }

  let extra = 0;
  const rest = [...files]
    .filter(([path, one]) => !shown.has(path) && !one.binary && (/^readme/i.test(path) || one.text.length <= 2000))
    .sort(([a], [b]) => Number(/^readme/i.test(b)) - Number(/^readme/i.test(a)));
  for (const [path, source] of rest) {
    const body = whole(source.text, 3000);
    if ((extra += body.length) > OTHER_ROOM) break;
    add(`other file: ${path}`, body);
  }
  if (omitted.length) {
    text += `\nLeft out for size (${omitted.length}): ${omitted.slice(0, 20).join("; ")}\n`;
  }

  const unseen = [...quick.places].filter(([path, categories]) => {
    const source = files.get(path);
    return source && !read.has(path) && !covers(ranges.get(path) ?? [], source.text, categories);
  });
  const unshown = [
    ...quick.unread,
    ...quick.install.files.filter((path) => !read.has(path)),
    ...unseen.map(([p]) => p),
  ];
  return { text, unshown: [...new Set(unshown)] };
}
