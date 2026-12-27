import { lstatSync } from "node:fs";
import { join, sep } from "node:path";
import type { Step } from "~/undo/changes.ts";
import {
  ABSENT,
  caseTwins,
  copying,
  type Current,
  isSameState,
  isThereByName,
  linkedAbove,
  type Make,
  readState,
  replaceFile,
  writing,
} from "~/undo/file-state.ts";
import {
  type History,
  holdsSomething,
  MOST_RUNS,
  openHistory,
  type Replaced,
  type Run,
  type Undone,
  type UndoHistory,
} from "~/undo/history.ts";
import { keptFolder, newKeptFolder } from "~/undo/kept.ts";
import { recover } from "~/undo/recorder.ts";
import { coversWholeFolder } from "~/undo/snapshot.ts";
import type { Doubt } from "~/undo/watch.ts";

export type Direction = "undo" | "back";

export type DoubtKind = "changedSince" | Doubt;

type Candidate = Step & { source?: string };

export type Finding = { change: Candidate; current: Current; kind: "ready" | "already" | "blocked" | DoubtKind };

export type Offer = {
  run: Run;
  direction: Direction;
  findings: Finding[];
  passes: boolean;
  hasOlder: boolean;
  past: number;
};

export type Busy = { title: string; startedAt: number };

export type Listing = {
  offers: Partial<Record<Direction, Offer>>;
  busy?: Busy;
  isWhole: boolean;
  problem?: string;
};

export type Outcome =
  | { kind: "done"; restored: string[]; left: string[]; keptIn?: string }
  | { kind: "passed" }
  | { kind: "busy"; run: Busy }
  | { kind: "outdated" };

const PATIENCE_MS = 2000;

const DOUBTS = {
  changedSince: true,
  onlyCopy: true,
  besideRun: true,
  cutOff: true,
  mayBeOlder: true,
  editedBetween: true,
} satisfies Record<DoubtKind, true>;

export const isDoubted = (kind: Finding["kind"]): kind is DoubtKind => kind in DOUBTS;

const isSpent = (findings: Finding[]) => findings.every(({ kind }) => kind === "already" || kind === "blocked");

function isMissing({ source, before }: Candidate) {
  if (source === undefined || before.kind === "absent") return false;
  const { state } = readState(source);
  return state.kind === "unkept" || !isSameState(state, before);
}

function inspect(folder: string, change: Candidate, changes: Candidate[]): Finding {
  const blocked = { change, current: ABSENT, kind: "blocked" } satisfies Finding;
  const link = linkedAbove(folder, change.path);
  if (link !== undefined && !changes.some((each) => each.path === link && madeLink(folder, each))) return blocked;
  const isTwinElsewhere =
    caseTwins(changes.map((each) => each.path)).has(change.path) && !isThereByName(folder, change.path);
  const isAway = link !== undefined || isTwinElsewhere;
  const { state: current } = isAway ? { state: ABSENT } : readState(join(folder, change.path));
  if (current.kind === "unkept") return blocked;
  if (isSameState(current, change.before)) return { change, current, kind: "already" };
  if (isMissing(change)) return blocked;
  if (!isSameState(current, change.after)) return { change, current, kind: "changedSince" };
  return { change, current, kind: change.doubt ?? "ready" };
}

function madeLink(folder: string, { path, before, after }: Candidate) {
  if (before.kind !== "absent" || after.kind !== "symlink") return false;
  const { state } = readState(join(folder, path));
  return state.kind !== "unkept" && isSameState(state, after);
}

function judged(folder: string, changes: Candidate[]) {
  const found = changes.map((change) => inspect(folder, change, changes));
  const byPath = new Map(found.map((finding) => [finding.change.path, finding]));
  return found.map((finding) => {
    const link = linkedAbove(folder, finding.change.path);
    const kind = link === undefined ? undefined : byPath.get(link)?.kind;
    return finding.kind === "ready" && kind && isDoubted(kind) ? { ...finding, kind } : finding;
  });
}

function guardingCopies(folder: string, findings: Finding[], skipped: string[]) {
  const unrestored = findings.filter(({ kind }) => kind !== "ready" && kind !== "already");
  const needed = blobsOfBefore(unrestored);
  const mayBeMoved =
    unrestored.some(({ change }) => change.after.kind === "absent") ||
    skipped.some((path) => !lstatSync(join(folder, path), { throwIfNoEntry: false }));
  return findings.map((finding) => {
    const holds = mayBeMoved ? finding.current.kind !== "absent" : isNeeded(needed, finding.current);
    return finding.kind === "ready" && holds ? { ...finding, kind: "onlyCopy" as const } : finding;
  });
}

const blobsOfBefore = (findings: Finding[]) =>
  new Set(findings.flatMap(({ change }) => ("blob" in change.before ? [change.before.blob] : [])));

const isNeeded = (needed: Set<string>, current: Current) => "blob" in current && needed.has(current.blob);

function offeredUndo({ runs }: History, past: number): Offer | undefined {
  const at = runs.length - 1 - past;
  const run = runs[at];
  if (!run) return undefined;
  const findings = guardingCopies(run.folder, judged(run.folder, run.changes), run.skipped);
  const hasOlder = at > 0;
  return { run, direction: "undo", findings, passes: isSpent(findings) && hasOlder, hasOlder, past };
}

const lastApplied = (undone: Undone[]) => undone.findLast((step) => step.files.length > 0);

function offeredBack(store: string, { undone }: History): Offer | undefined {
  const step = lastApplied(undone);
  if (!step) return undefined;
  const changes = step.files.map(({ path, was, wrote, from, lines }) => {
    const source = join(keptFolder(store, from), path);
    return { path, before: was, after: wrote, source, lines };
  });
  const findings = judged(step.run.folder, changes);
  return { run: step.run, direction: "back", findings, passes: isSpent(findings), hasOlder: false, past: 0 };
}

const offered = (store: string, record: History, direction: Direction, past = 0) =>
  direction === "undo" ? offeredUndo(record, past) : offeredBack(store, record);

const overlaps = (one: string, other: string, separator = sep) =>
  one === other || one.startsWith(`${other}${separator}`) || other.startsWith(`${one}${separator}`);

async function busyIn(history: UndoHistory, folder: string): Promise<Busy | undefined> {
  const found = (await history.openRuns()).find((one) => one.isAlive && overlaps(one.run.folder, folder));
  return found && { title: found.run.title, startedAt: found.run.startedAt };
}

async function settled(history: UndoHistory, folder: string) {
  const deadline = performance.now() + PATIENCE_MS;
  while ((await busyIn(history, folder)) && performance.now() <= deadline) await Bun.sleep(50);
}

export async function listUndo(store: string, folder: string, { isGlobal = false, past = 0 } = {}): Promise<Listing> {
  const history = openHistory(store);
  await history.repository.create();
  await settled(history, folder);
  using _lock = await history.lock();
  const record = await history.read();
  await recover(history, record);
  const { problem, coverage } = record;
  const isWhole = !isGlobal && coverage.kind === "whole" && coversWholeFolder(folder);
  const offers = { undo: offered(store, record, "undo", past), back: offered(store, record, "back") };
  return { offers, busy: await busyIn(history, folder), isWhole, problem };
}

export type Choice = { includesChanged: boolean };

function choose(findings: Finding[], shown: Offer, { includesChanged }: Choice) {
  const agreed = new Map(shown.findings.map((finding) => [finding.change.path, finding.current]));
  const isWanted = ({ change, current, kind }: Finding) => {
    const seen = agreed.get(change.path);
    if (kind === "ready") return true;
    return isDoubted(kind) && includesChanged && seen !== undefined && isSameState(seen, current);
  };
  const wanted = findings.filter(isWanted);
  const left = findings.filter((finding) => finding.kind !== "already" && !wanted.includes(finding));
  return { wanted, left: paths(left) };
}

const folded = ({ change }: Finding) => change.path.toLowerCase();

function inSafeOrder(wanted: Finding[]) {
  const writes = wanted.filter(({ change }) => change.before.kind !== "absent");
  const rank = ({ change }: Finding) => {
    if (change.before.kind !== "absent") return 1;
    return writes.some((write) => overlaps(folded(write), change.path.toLowerCase(), "/")) ? 0 : 2;
  };
  return wanted.toSorted((one, other) => rank(one) - rank(other));
}

async function makers(history: UndoHistory, wanted: Finding[]) {
  const stored = wanted.flatMap(({ change: { source, before } }) =>
    source === undefined && "blob" in before ? [before.blob] : [],
  );
  const contents = await history.repository.contentsOf([...new Set(stored)]);
  return ({ before, after, source }: Candidate): Make | undefined => {
    if (before.kind === "absent") return undefined;
    const keepsMode = "mode" in before && "mode" in after && before.mode === after.mode;
    if (source !== undefined) return copying(source, { keepsMode });
    if (before.kind === "large") throw new Error("A large file has no stored content");
    return writing(before, contents.get(before.blob)!, { keepsMode });
  };
}

async function write(history: UndoHistory, folder: string, wanted: Finding[], kept: string) {
  const make = await makers(history, wanted);
  const restored: string[] = [];
  const failed: string[] = [];
  const needed = new Set<string>();
  for (const { change, current } of inSafeOrder(wanted)) {
    const { path, before } = change;
    const aside = { to: join(kept, path), moving: history.moving };
    const replacement = { expected: current, aside, make: make(change) };
    const isDone = !isNeeded(needed, current) && (await replaceFile(folder, path, replacement).catch(() => false));
    (isDone ? restored : failed).push(path);
    if (!isDone && "blob" in before) needed.add(before.blob);
  }
  return { restored: restored.toSorted(), failed };
}

function replacedBy(wanted: Finding[], from: string): Replaced[] {
  return wanted.map(({ change, current, kind }) => {
    const { path, before, lines } = change;
    const reversed = kind === "ready" && lines ? { added: lines.removed, removed: lines.added } : undefined;
    if (before.kind === "large") throw new Error("A large file has no stored content");
    return { path, was: current, wrote: before, from, lines: reversed };
  });
}

function remember({ undone }: History, run: Run, files: Replaced[]): Undone[] {
  const isSameAttempt = (one: Undone) => one.run.id === run.id && !one.isLeftBehind;
  const earlier = undone.find(isSameAttempt)?.files ?? [];
  const merged = new Map([...earlier, ...files].map((file) => [file.path, file]));
  const others = undone.filter((one) => !isSameAttempt(one));
  return [...others, { run, files: [...merged.values()] }].slice(-MOST_RUNS);
}

function retire(record: History, run: Run, files: Replaced[]) {
  record.undone = remember(record, run, files);
  record.runs = record.runs.filter((each) => each.id !== run.id);
}

function reachedByTakeBack(undone: Undone[]) {
  const applies = (step: Undone) => step.files.length > 0;
  const at = undone.findLastIndex(applies);
  const first = undone.slice(0, at).findLastIndex(applies) + 1;
  return { step: undone[at]!, earlier: undone.slice(0, first), returned: undone.slice(first).map((one) => one.run) };
}

function takeBack(record: History, done: ReadonlySet<string>) {
  const { step, earlier, returned } = reachedByTakeBack(record.undone);
  const files = step.files.filter((file) => !done.has(file.path));
  const leftBehind: Undone[] = files.length > 0 ? [{ run: step.run, files, isLeftBehind: true }] : [];
  record.undone = [...leftBehind, ...earlier];
  const ids = new Set(returned.map((each) => each.id));
  record.runs = [...record.runs.filter((each) => !ids.has(each.id)), ...returned]
    .filter(holdsSomething)
    .toSorted((one, other) => one.endedAt - other.endedAt)
    .slice(-MOST_RUNS);
}

type Written = { planned: Replaced[]; restored: string[] };

function settle(history: History, { run, direction, findings }: Offer, { planned, restored }: Written) {
  switch (direction) {
    case "undo": {
      retire(
        history,
        run,
        planned.filter((file) => restored.includes(file.path)),
      );
      break;
    }
    case "back": {
      const already = findings.filter(({ kind }) => kind === "already").map((finding) => finding.change.path);
      takeBack(history, new Set([...restored, ...already]));
      break;
    }
    default:
      direction satisfies never;
  }
  if (restored.length === 0) return;
  const kind = direction === "undo" ? "undone" : "restored";
  history.notes.push({ session: run.session, kind, files: restored });
}

const paths = (findings: Finding[]) => findings.map((finding) => finding.change.path);

export async function applyUndo(store: string, shown: Offer, choice: Choice): Promise<Outcome> {
  const history = openHistory(store);
  using _lock = await history.lock();
  const busy = await busyIn(history, shown.run.folder);
  if (busy) return { kind: "busy", run: busy };
  const record = await history.read();
  const offer = offered(store, record, shown.direction, shown.past);
  const isAsShown = offer?.run.id === shown.run.id && offer.run.endedAt === shown.run.endedAt;
  if (!offer || !isAsShown) return { kind: "outdated" };
  const { run, direction, findings } = offer;
  if (offer.passes && direction === "undo") {
    retire(record, run, []);
    await history.write(record);
    return { kind: "passed" };
  }
  const { wanted, left } = choose(findings, shown, choice);
  if (wanted.length === 0 && left.length > 0) return { kind: "done", restored: [], left };

  const from = await newKeptFolder(store).catch(() => undefined);
  if (from === undefined) return { kind: "done", restored: [], left: [...left, ...paths(wanted)].toSorted() };
  const kept = keptFolder(store, from);
  const planned = direction === "undo" ? replacedBy(wanted, from) : [];
  if (direction === "undo") await history.write({ ...record, undone: remember(record, run, planned) });
  const { restored, failed } = await write(history, run.folder, wanted, kept);
  if (restored.length > 0 || failed.length === 0) settle(record, offer, { planned, restored });
  await history.write(record);
  if (wanted.length === 0 && direction === "back") return { kind: "passed" };
  const hasKept = wanted.some(({ change }) => lstatSync(join(kept, change.path), { throwIfNoEntry: false }));
  return { kind: "done", restored, left: [...left, ...failed].toSorted(), ...(hasKept && { keptIn: kept }) };
}
