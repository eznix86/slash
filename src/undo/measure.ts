import { lstatSync } from "node:fs";
import { join } from "node:path";
import { type Change, changesBetween, withLineCounts } from "~/undo/changes.ts";
import { type FileState, isSameState, isStorable, readState, signatureOf } from "~/undo/file-state.ts";
import type { OpenRun } from "~/undo/history.ts";
import type { Repository } from "~/undo/repository.ts";
import { type Limits, type Modes, takeSnapshot } from "~/undo/snapshot.ts";
import { doubtOf } from "~/undo/watch.ts";

export type Closing = { limits: Limits; isInterrupted?: boolean };

type Measuring = Closing & {
  hidden: string;
  inodesAtStart: (open: OpenRun, paths: string[]) => Promise<Map<string, number>>;
};

type Caution = { isCovered?: boolean; hasLostIgnored?: boolean };

type Scope<Kind> = Extract<OpenRun["scope"], { kind: Kind }>;

export async function measure(repository: Repository, open: OpenRun, measuring: Measuring) {
  const { scope } = open;
  switch (scope.kind) {
    case "folder":
      return measureFolder(repository, open, scope, measuring);
    case "touched":
    case "partial":
      return measureTouched(repository, open, scope, measuring);
  }
}

function judge(
  { folder, watched }: OpenRun,
  change: Change,
  {
    inodes,
    isInterrupted,
    isCovered,
    hasLostIgnored,
  }: Caution & { inodes: Map<string, number>; isInterrupted?: boolean },
): Change {
  const inodeAtStart = change.before.kind === "absent" ? undefined : inodes.get(change.path);
  const found = isInterrupted ? "cutOff" : doubtOf(watched, { folder, change, inodeAtStart });
  const older = isCovered && change.before.kind === "absent" ? "mayBeOlder" : undefined;
  const lost = hasLostIgnored && change.after.kind !== "absent" ? "onlyCopy" : undefined;
  const doubt = found ?? older ?? lost;
  return doubt ? { ...change, doubt } : change;
}

export function withMode(state: FileState, modes: Modes, path: string): FileState {
  if (state.kind === "absent" || state.kind === "symlink") return state;
  return { ...state, mode: modes[path] ?? (state.kind === "executable" ? 0o755 : 0o644) };
}

async function measureFolder(repository: Repository, open: OpenRun, scope: Scope<"folder">, measuring: Measuring) {
  const { hidden, limits, isInterrupted, inodesAtStart } = measuring;
  const taken = await takeSnapshot(repository, { folder: open.folder, hidden, limits, startedAt: scope });
  if (taken.kind !== "taken") throw new Error("The folder grew too big to be read again, so this run is not kept");
  const now = taken.snapshot;
  const skipped = Object.keys({ ...scope.skipped, ...now.skipped })
    .filter((path) => path.startsWith(now.prefix) && scope.skipped[path] !== now.skipped[path])
    .map((path) => path.slice(now.prefix.length));
  const unkept = new Set(Object.keys({ ...scope.skipped, ...now.skipped }));
  const covered = new Set(scope.covered);
  const coveredFolders = scope.covered.filter((path) => path.endsWith("/"));
  const hasLostIgnored = scope.covered.some(
    (path) =>
      !`/${path}`.includes("/node_modules/") && !lstatSync(join(scope.workTree, path), { throwIfNoEntry: false }),
  );
  const between = await changesBetween(repository, scope.tree, now.tree, scope.prefix);
  const present = between.filter((change) => change.before.kind !== "absent" && change.after.kind !== "absent");
  const inodes = await inodesAtStart(
    open,
    present.map((change) => change.path),
  );
  const changes = between.flatMap((change) => {
    const path = `${scope.prefix}${change.path}`;
    if (unkept.has(path)) return [];
    const before = withMode(change.before, scope.modes, path);
    const after = withMode(change.after, now.modes, path);
    const isCovered = covered.has(path) || coveredFolders.some((each) => path.startsWith(each));
    return [judge(open, { ...change, before, after }, { inodes, isInterrupted, isCovered, hasLostIgnored })];
  });
  return { changes, skipped };
}

async function measureTouched(
  repository: Repository,
  open: OpenRun,
  { files }: Scope<"touched" | "partial">,
  { isInterrupted, inodesAtStart }: Measuring,
) {
  const inodes = await inodesAtStart(open, []);
  const changes: Change[] = [];
  const skipped: string[] = [];
  for (const [path, before] of Object.entries(files)) {
    const full = join(open.folder, path);
    const found = readState(full);
    if (before.kind === "unkept" || !isStorable(found.state)) {
      const signature = before.kind === "unkept" ? before.signature : "";
      if (signature !== signatureOf(full)) skipped.push(path);
      continue;
    }
    const after = found.state;
    if (isSameState(before, after)) continue;
    if ("content" in found && found.content) await repository.save(found.content);
    changes.push(judge(open, { path, before, after }, { inodes, isInterrupted }));
  }
  return { changes: await withLineCounts(repository, changes), skipped };
}
