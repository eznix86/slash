import { mkdir, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { keepCommits } from "~/jobs/commits.ts";
import { cloneProject } from "~/jobs/clone.ts";
import { copiesDirectory, makeCopyDirectory, removeCopy } from "~/jobs/copies.ts";
import { type CopyState, copyState, headOf } from "~/jobs/copy-state.ts";
import type { Delivery } from "~/jobs/delivery.ts";
import type { CopyPlan } from "~/jobs/plan.ts";
import { hasMarkers, judgeThreeWay } from "~/jobs/three-way.ts";
import { waitForLock } from "~/support/lock.ts";
import { type Change, changesBetween } from "~/undo/changes.ts";
import { type Delivering, recordDelivered } from "~/undo/delivered.ts";
import { ABSENT, type FileState, isStorable, linkedAbove, readState, replaceFile, writing } from "~/undo/file-state.ts";
import { openHistory, type UndoHistory } from "~/undo/history.ts";
import { keptFolder, newKeptFolder } from "~/undo/kept.ts";
import { withMode } from "~/undo/measure.ts";
import { openRepository } from "~/undo/repository.ts";

const STORE = "_job";
const ATTEMPTS = 3;

const removalsFirst = (changes: Change[]) =>
  changes.toSorted((one, other) => Number(other.after.kind === "absent") - Number(one.after.kind === "absent"));

export type CopyRequest = { home: string; plan: CopyPlan; signal: AbortSignal };

export type DeliveryRequest = { undo: string; run: Delivering; branch: string; mayAsk: boolean };

export type Outcome = { delivery: Delivery; unsolved: string[] };

type Bringing =
  | { kind: "written"; change: Change }
  | { kind: "same" }
  | { kind: "conflict"; merged?: Uint8Array; current: FileState };

export async function openJobCopy({ home, plan, signal }: CopyRequest) {
  const directory = makeCopyDirectory(home, plan.name);
  const store = join(directory, basename(plan.copy) === STORE ? `${STORE}-store` : STORE);
  const repository = openRepository(store);
  const snapshotting = { repository, store, copy: plan.copy };
  try {
    await cloneProject(plan.original, plan.copy, signal);
    await repository.create();
    const head = await headOf(plan.copy);
    return jobCopy(home, plan, store, { base: await copyState(snapshotting), head });
  } catch (error) {
    removeCopy(home, plan.name);
    throw error;
  }
}

function jobCopy(home: string, plan: CopyPlan, store: string, start: { base: CopyState; head?: string }) {
  const repository = openRepository(store);
  const snapshotting = { repository, store, copy: plan.copy };
  const marked = new Set<string>();
  let base = start.base;
  let head = start.head;
  let branch: string | undefined;
  let changed: Delivery["changed"] = [];

  const read = (now: CopyState) => ({
    async changes() {
      const unkept = new Set([...Object.keys(base.skipped), ...Object.keys(now.skipped)]);
      const between = await changesBetween(repository, base.tree, now.tree, "");
      return between
        .filter(({ path }) => !unkept.has(path))
        .map((change) => ({
          ...change,
          before: withMode(change.before, base.modes, change.path),
          after: withMode(change.after, now.modes, change.path),
        }));
    },
    left() {
      const skipped = new Set([...Object.keys(base.skipped), ...Object.keys(now.skipped)]);
      const nested = new Set([...Object.keys(base.nested), ...Object.keys(now.nested)]);
      return [
        ...[...skipped].filter((path) => base.skipped[path] !== now.skipped[path]),
        ...[...nested].filter((path) => base.nested[path] !== now.nested[path]),
      ];
    },
  });

  async function contentOf(blob: string, path: string) {
    const here = readState(join(plan.original, path));
    if ("content" in here && here.content && "blob" in here.state && here.state.blob === blob) return here.content;
    return (await repository.contentsOf([blob])).get(blob)!;
  }

  async function isStillMarked(path: string, theirs: FileState) {
    if (!marked.has(path) || theirs.kind === "absent") return false;
    return hasMarkers((await repository.contentsOf([theirs.blob])).get(theirs.blob)!);
  }

  async function bring(history: UndoHistory, change: Change, kept: string): Promise<Bringing> {
    const { path } = change;
    const content = (blob: string) => contentOf(blob, path);
    const refused = { kind: "conflict", current: change.before } as const;
    if (await isStillMarked(path, change.after)) return refused;
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      const isLinked = linkedAbove(plan.original, path) !== undefined;
      const { state: current } = isLinked ? { state: ABSENT } : readState(join(plan.original, path));
      if (!isStorable(current)) return refused;
      const sides = { base: change.before, current, theirs: change.after };
      const verdict = await judgeThreeWay({ repository, scratch: store, contentOf: content }, sides);
      if (verdict.kind === "same") return { kind: "same" };
      if (verdict.kind === "conflict") {
        if (current.kind !== "absent") await repository.save(await content(current.blob));
        return { kind: "conflict", merged: verdict.merged, current };
      }
      if (isLinked) return refused;
      const { state } = verdict;
      const written = state.kind === "absent" ? undefined : (verdict.content ?? (await content(state.blob)));
      if (current.kind !== "absent") await history.repository.save(await content(current.blob));
      if (written) await history.repository.save(written);
      const make = state.kind === "absent" ? undefined : writing(state, written!, { keepsMode: false });
      const aside = { to: join(kept, path), moving: history.moving };
      const isDone = await replaceFile(plan.original, path, { expected: current, aside, make }).catch(() => false);
      if (isDone) return { kind: "written", change: { path, before: current, after: state } };
    }
    return refused;
  }

  async function markInCopy(path: string, content: Uint8Array) {
    const { state } = readState(join(plan.copy, path));
    if (!isStorable(state) || state.kind === "absent") return false;
    const merged = { kind: state.kind, blob: await repository.save(content), mode: state.mode };
    const aside = { to: join(store, "replaced", crypto.randomUUID()), moving: join(store, "moving") };
    const make = writing(merged, content, { keepsMode: true });
    return replaceFile(plan.copy, path, { expected: state, aside, make });
  }

  async function newBase(now: CopyState, held: Map<string, FileState>) {
    const index = join(store, "base-index");
    await rm(index, { force: true });
    const at = { index, workTree: plan.copy };
    await repository.git(["read-tree", now.tree], at);
    const modes = { ...now.modes };
    const lines = [...held].map(([path, state]) => {
      delete modes[path];
      if (state.kind === "absent") return `0 ${"0".repeat(40)}\t${path}\0`;
      if (state.mode !== undefined && state.kind !== "symlink") modes[path] = state.mode;
      const mode = { file: "100644", executable: "100755", symlink: "120000" }[state.kind];
      return `${mode} ${state.blob}\t${path}\0`;
    });
    await repository.git(["update-index", "-z", "--index-info"], { ...at, input: lines.join("") });
    const tree = (await repository.git(["write-tree"], at).then((bytes) => new TextDecoder().decode(bytes))).trim();
    await repository.keepTree("base", tree);
    return { ...now, tree, modes, skipped: base.skipped, nested: base.nested };
  }

  async function commits(wanted: string) {
    const now = await headOf(plan.copy);
    if (now === undefined || now === head) return;
    branch = await keepCommits({ original: plan.original, copy: plan.copy, head: now, wanted, branch });
    head = now;
  }

  async function bringAll(history: UndoHistory, changes: Change[], kept: string, mayAsk: boolean) {
    const written: Change[] = [];
    const held = new Map<string, FileState>();
    const conflicts: string[] = [];
    const unsolved: string[] = [];
    for (const change of removalsFirst(changes)) {
      const brought = await bring(history, change, kept);
      switch (brought.kind) {
        case "written":
          written.push(brought.change);
          marked.delete(change.path);
          break;
        case "same":
          marked.delete(change.path);
          break;
        case "conflict": {
          conflicts.push(change.path);
          const isAsked = mayAsk && brought.merged !== undefined && (await markInCopy(change.path, brought.merged));
          held.set(change.path, isAsked ? brought.current : change.before);
          if (!isAsked) break;
          marked.add(change.path);
          unsolved.push(change.path);
          break;
        }
        default:
          brought satisfies never;
      }
    }
    return { written, held, conflicts, unsolved };
  }

  async function bringOver(changes: Change[], { undo, run, mayAsk }: DeliveryRequest) {
    if (changes.length === 0) return { written: [], held: new Map<string, FileState>(), conflicts: [], unsolved: [] };
    await mkdir(dirname(undo), { recursive: true, mode: 0o700 });
    const history = openHistory(undo);
    using _project = await waitForLock(join(copiesDirectory(home), `project-${Bun.hash(plan.original)}.lock`));
    using _history = await history.lock();
    const kept = keptFolder(undo, await newKeptFolder(undo));
    const brought = await bringAll(history, changes, kept, mayAsk);
    if (brought.written.length > 0) {
      const whole = await recordDelivered(history, { ...run, folder: plan.original }, brought.written);
      changed = whole.map(({ path, lines }) => ({ path, ...lines }));
    }
    return brought;
  }

  async function deliver(request: DeliveryRequest): Promise<Outcome> {
    const now = await copyState(snapshotting);
    const { held, conflicts, unsolved } = await bringOver(await read(now).changes(), request);
    await commits(request.branch);
    const left = read(now).left();
    base = await newBase(now, held);
    const hasRest = conflicts.length > 0 || left.length > 0;
    const delivery = {
      folder: plan.original,
      changed,
      conflicts,
      left,
      ...(branch !== undefined && { branch }),
      ...(hasRest && { copy: plan.copy }),
    };
    return { delivery, unsolved };
  }

  async function holdsMore() {
    const now = await copyState(snapshotting);
    const { changes, left } = read(now);
    const differs = (await changes()).some(({ path, after }) => {
      const { state } = readState(join(plan.original, path));
      return (
        !isStorable(state) ||
        state.kind !== after.kind ||
        ("blob" in state && "blob" in after && state.blob !== after.blob)
      );
    });
    const committed = await headOf(plan.copy);
    return differs || left().length > 0 || (committed !== undefined && committed !== head);
  }

  return { plan, deliver, holdsMore, remove: () => removeCopy(home, plan.name) };
}

export type JobCopy = Awaited<ReturnType<typeof openJobCopy>>;
