import { mkdir, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { keepCommit, keepTag, keyOf, type Tip, tipsOf } from "~/jobs/commits.ts";
import { cloneProject, leaveOut } from "~/jobs/clone.ts";
import { copiesDirectory, makeCopyDirectory, removeCopy } from "~/jobs/copies.ts";
import { type CopyState, copyState } from "~/jobs/copy-state.ts";
import type { Delivery } from "~/jobs/delivery.ts";
import type { CopyPlan } from "~/jobs/plan.ts";
import { isUnder } from "~/sandbox/hidden.ts";
import { spellings } from "~/sandbox/rule-files.ts";
import { hasMarkers, judgeThreeWay } from "~/jobs/three-way.ts";
import { hasCode } from "~/support/files.ts";
import { waitForLockRemovedOnRelease } from "~/support/lock.ts";
import { messageOf } from "~/support/message-of.ts";
import { finishMoves } from "~/undo/aside.ts";
import { type Change, changesBetween } from "~/undo/changes.ts";
import { type Delivering, openDelivered } from "~/undo/delivered.ts";
import {
  ABSENT,
  caseTwins,
  type FileState,
  isSameState,
  isStorable,
  isThereByName,
  linkedAbove,
  readState,
  replaceFile,
  writing,
} from "~/undo/file-state.ts";
import { openHistory, type UndoHistory } from "~/undo/history.ts";
import { keptFolder, newKeptFolder } from "~/undo/kept.ts";
import { withMode } from "~/undo/measure.ts";
import { openRepository } from "~/undo/repository.ts";

const STORE = "_job";
const JOB_SETTINGS = ["core.ignorecase=false"];
const ATTEMPTS = 3;
const IN_THE_WAY = ["ENOTEMPTY", "EEXIST", "ENOTDIR", "EISDIR"];

const removalsFirst = (changes: Change[]) =>
  changes.toSorted((one, other) => Number(other.after.kind === "absent") - Number(one.after.kind === "absent"));

export type CopyRequest = { home: string; plan: CopyPlan; signal: AbortSignal; hidden?: readonly string[] };

export type DeliveryRequest = {
  undo: string;
  run: Delivering;
  branch: string;
  mayAsk: boolean;
  starting?: () => void;
};

export type Outcome = { delivery: Delivery; unsolved: string[] };

type Planned = { kind: "write"; change: Change; content?: Uint8Array };

type Judged = Planned | { kind: "same" } | { kind: "conflict"; merged?: Uint8Array; current: FileState };

type Names = { removed: ReadonlySet<string>; twins: ReadonlySet<string> };

type Brought = { held: Map<string, FileState>; conflicts: string[]; unsolved: string[]; failure?: string };

const namesIn = (changes: Change[]): Names => ({
  removed: new Set(changes.filter(({ after }) => after.kind === "absent").map(({ path }) => path)),
  twins: caseTwins(changes.map(({ path }) => path)),
});

const nothingBrought = (): Brought => ({ held: new Map(), conflicts: [], unsolved: [] });

export async function openJobCopy({ home, plan, signal, hidden = [] }: CopyRequest) {
  const directory = makeCopyDirectory(home, plan.name);
  const store = join(directory, basename(plan.copy) === STORE ? `${STORE}-store` : STORE);
  const repository = openRepository(store, JOB_SETTINGS);
  const snapshotting = { repository, store, copy: plan.copy };
  try {
    await cloneProject(plan.original, plan.copy, signal);
    await leaveOut(plan, hidden);
    await repository.create();
    const tips = await tipsOf(plan.copy);
    return jobCopy(home, plan, store, { base: await copyState(snapshotting), tips, hidden });
  } catch (error) {
    removeCopy(home, plan.name);
    throw error;
  }
}

function jobCopy(
  home: string,
  plan: CopyPlan,
  store: string,
  start: { base: CopyState; tips: Tip[]; hidden: readonly string[] },
) {
  const repository = openRepository(store, JOB_SETTINGS);
  const snapshotting = { repository, store, copy: plan.copy };
  const marked = new Set<string>();
  let base = start.base;
  const hidden = spellings(start.hidden);
  const seen = new Set(start.tips.map(keyOf));
  const tags: string[] = [];
  const branchOf = new Map<string, string>();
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
      const changedIn = (side: "skipped" | "nested") => {
        const paths = new Set([...Object.keys(base[side]), ...Object.keys(now[side])]);
        return [...paths].filter((path) => base[side][path] !== now[side][path]);
      };
      const ignored = Object.keys(now.ignored).filter(
        (path) => base.ignored[path] !== now.ignored[path] && !isAlreadyThere(path),
      );
      return [...changedIn("skipped"), ...changedIn("nested"), ...ignored.toSorted()];
    },
  });

  function isAlreadyThere(path: string) {
    const [mine, theirs] = [plan.original, plan.copy].map((folder) => readState(join(folder, path)).state);
    return (
      mine !== undefined && theirs !== undefined && "blob" in mine && isStorable(theirs) && isSameState(mine, theirs)
    );
  }

  async function contentOf(blob: string, path: string) {
    const here = readState(join(plan.original, path));
    if ("content" in here && here.content && "blob" in here.state && here.state.blob === blob) return here.content;
    return (await repository.contentsOf([blob])).get(blob)!;
  }

  async function isStillMarked(path: string, theirs: FileState) {
    if (!marked.has(path) || theirs.kind === "absent") return false;
    return hasMarkers((await repository.contentsOf([theirs.blob])).get(theirs.blob)!);
  }

  function currentOf(path: string, { removed, twins }: Names) {
    const linked = linkedAbove(plan.original, path);
    if (linked !== undefined) return removed.has(linked) ? ABSENT : undefined;
    if (twins.has(path) && !isThereByName(plan.original, path)) return ABSENT;
    return readState(join(plan.original, path)).state;
  }

  async function judge(history: UndoHistory, change: Change, names: Names): Promise<Judged> {
    const { path } = change;
    const content = (blob: string) => contentOf(blob, path);
    const refused = { kind: "conflict", current: change.before } as const;
    if (isUnder(spellings([join(plan.original, path)]), hidden)) return refused;
    const current = currentOf(path, names);
    if (!current || !isStorable(current) || (await isStillMarked(path, change.after))) return refused;
    const sides = { base: change.before, current, theirs: change.after };
    const verdict = await judgeThreeWay({ repository, scratch: store, contentOf: content }, sides);
    if (verdict.kind === "same") return { kind: "same" };
    if (verdict.kind === "conflict") {
      if (current.kind !== "absent") await repository.save(await content(current.blob));
      return { kind: "conflict", merged: verdict.merged, current };
    }
    const { state } = verdict;
    const written = state.kind === "absent" ? undefined : (verdict.content ?? (await content(state.blob)));
    if (current.kind !== "absent") await history.repository.save(await content(current.blob));
    if (written) await history.repository.save(written);
    return { kind: "write", change: { path, before: current, after: state }, content: written };
  }

  async function replace(history: UndoHistory, { change, content }: Planned, kept: string) {
    const { path, before, after } = change;
    const make = after.kind === "absent" ? undefined : writing(after, content!, { keepsMode: false });
    const aside = { to: join(kept, path), moving: history.moving };
    try {
      return await replaceFile(plan.original, path, { expected: before, aside, make });
    } catch (error) {
      if (IN_THE_WAY.some((code) => hasCode(error, code))) return false;
      throw error;
    }
  }

  async function markInCopy({ path, after }: Change, content: Uint8Array) {
    const { state } = readState(join(plan.copy, path));
    if (!isStorable(state) || state.kind === "absent" || !isSameState(state, after)) return false;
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
    return { ...now, tree, modes, skipped: base.skipped, nested: base.nested, ignored: base.ignored };
  }

  async function keepTip(tip: Tip, wanted: string) {
    const bringing = { original: plan.original, copy: plan.copy, wanted, tip, earlier: branchOf.get(tip.name) };
    if (tip.kind === "tag") {
      const tag = await keepTag(bringing);
      if (tag !== undefined) tags.push(tag);
      return;
    }
    const branch = await keepCommit(bringing);
    if (branch !== undefined) branchOf.set(tip.name, branch);
  }

  async function commits(wanted: string) {
    const complaints: string[] = [];
    for (const tip of await tipsOf(plan.copy)) {
      if (seen.has(keyOf(tip))) continue;
      try {
        await keepTip(tip, wanted);
        seen.add(keyOf(tip));
      } catch (error) {
        complaints.push(messageOf(error));
      }
    }
    return complaints;
  }

  async function bringAll(history: UndoHistory, changes: Change[], kept: string, request: DeliveryRequest) {
    const brought: Brought = {
      held: new Map(changes.map((change) => [change.path, change.before])),
      conflicts: [],
      unsolved: [],
    };
    const names = namesIn(changes);
    const record = await openDelivered(history, { ...request.run, folder: plan.original });
    const written: Change[] = [];
    let isRecorded = false;

    function settled(path: string) {
      brought.held.delete(path);
      marked.delete(path);
    }

    async function refuse(change: Change, { merged, current }: Extract<Judged, { kind: "conflict" }>) {
      const { path } = change;
      brought.conflicts.push(path);
      if (!request.mayAsk || merged === undefined || !(await markInCopy(change, merged))) return;
      brought.held.set(path, current);
      marked.add(path);
      brought.unsolved.push(path);
    }

    async function round(pending: Change[]) {
      const planned: [Change, Planned][] = [];
      for (const change of pending) {
        const judged = await judge(history, change, names);
        switch (judged.kind) {
          case "write":
            planned.push([change, judged]);
            break;
          case "same":
            settled(change.path);
            break;
          case "conflict":
            await refuse(change, judged);
            break;
          default:
            judged satisfies never;
        }
      }
      if (planned.length === 0) return [];
      request.starting?.();
      await record([...written, ...planned.map(([, write]) => write.change)]);
      isRecorded = true;
      const again: Change[] = [];
      for (const [change, write] of planned) {
        if (!(await replace(history, write, kept))) again.push(change);
        else {
          written.push(write.change);
          settled(change.path);
        }
      }
      return again;
    }

    try {
      let pending = removalsFirst(changes);
      for (let attempt = 1; attempt <= ATTEMPTS && pending.length > 0; attempt++) pending = await round(pending);
      brought.conflicts.push(...pending.map(({ path }) => path));
    } catch (error) {
      brought.failure = messageOf(error);
      brought.unsolved = [];
    }
    if (!isRecorded) return brought;
    try {
      const whole = await record(written);
      changed = whole.map(({ path, lines }) => ({ path, ...lines }));
    } catch (error) {
      brought.failure ??= messageOf(error);
      changed = written.map(({ path }) => ({ path }));
    }
    return brought;
  }

  async function bringOver(changes: Change[], request: DeliveryRequest) {
    if (changes.length === 0) return nothingBrought();
    await mkdir(dirname(request.undo), { recursive: true, mode: 0o700 });
    const history = openHistory(request.undo);
    const lock = join(copiesDirectory(home), `project-${Bun.hash(plan.original)}.lock`);
    using _project = await waitForLockRemovedOnRelease(lock);
    using _history = await history.lock();
    finishMoves(history.moving);
    const kept = keptFolder(request.undo, await newKeptFolder(request.undo));
    return bringAll(history, changes, kept, request);
  }

  async function deliver(request: DeliveryRequest): Promise<Outcome> {
    const now = await copyState(snapshotting);
    const { held, conflicts, unsolved, failure } = await bringOver(await read(now).changes(), request);
    const notes = failure === undefined ? [] : [`The delivery is not complete: ${failure}`];
    try {
      notes.push(...(await commits(request.branch)));
    } catch (error) {
      notes.push(messageOf(error));
    }
    const left = read(now).left();
    try {
      base = await newBase(now, held);
    } catch (error) {
      notes.push(messageOf(error));
    }
    const branches = [...new Set(branchOf.values())];
    const hasRest = conflicts.length > 0 || left.length > 0 || notes.length > 0;
    const delivery = {
      folder: plan.original,
      changed,
      conflicts,
      left,
      ...(branches.length > 0 && { branches }),
      ...(tags.length > 0 && { tags: [...tags] }),
      ...(notes.length > 0 && { note: notes.join(" · ") }),
      ...(hasRest && { copy: plan.copy }),
    };
    return { delivery, unsolved };
  }

  async function holdsMore() {
    const now = await copyState(snapshotting);
    const { changes, left } = read(now);
    const found = await changes();
    const names = namesIn(found);
    const differs = found.some(({ path, after }) => {
      const state = currentOf(path, names);
      return (
        !state ||
        !isStorable(state) ||
        state.kind !== after.kind ||
        ("blob" in state && "blob" in after && state.blob !== after.blob)
      );
    });
    const committed = (await tipsOf(plan.copy)).some((tip) => !seen.has(keyOf(tip)));
    return differs || left().length > 0 || committed;
  }

  return { plan, deliver, holdsMore, remove: () => removeCopy(home, plan.name) };
}

export type JobCopy = Awaited<ReturnType<typeof openJobCopy>>;
