import { copyFile, mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { dirname, join, sep } from "node:path";
import { readIfPresent } from "~/support/files.ts";
import { isHeld, waitForLock } from "~/support/lock.ts";
import { blobsIn, type Change, type Lines } from "~/undo/changes.ts";
import { type Closing, measure } from "~/undo/measure.ts";
import { type Current, type FileState, isSameState, isStorable, readState, signatureOf } from "~/undo/file-state.ts";
import { openRepository, userExcludes } from "~/undo/repository.ts";
import { type Limits, type Snapshot } from "~/undo/snapshot.ts";
import { type Edge, noteStrangers, stamp, type Watched } from "~/undo/watch.ts";

export const undoStore = (sessions: string) => join(sessions, "undo");

export const MOST_RUNS = 20;
const CLEAN_EVERY = 10;

export type Run = {
  id: string;
  folder: string;
  session: string;
  title: string;
  startedAt: number;
  endedAt: number;
  changes: Change[];
  skipped: string[];
  isShared: boolean;
  isInterrupted: boolean;
  reach: "usual" | "partial";
};

export const holdsSomething = ({ changes, skipped, reach }: Pick<Run, "changes" | "skipped" | "reach">) =>
  changes.length > 0 || skipped.length > 0 || reach === "partial";

export type Replaced = { path: string; was: Current; wrote: FileState; from: string; lines?: Lines };

export type Undone = { run: Run; files: Replaced[]; isLeftBehind?: boolean };

export type Note = { session: string; kind: "undone" | "restored"; files: string[] };

export type Coverage = { kind: "whole" } | { kind: "tooBig"; isSaid: boolean };

export type History = {
  runs: Run[];
  undone: Undone[];
  notes: Note[];
  coverage: Coverage;
  problem?: string;
  recorded: number;
};

export type Touched = FileState | { kind: "unkept"; signature: string };

export type OpenRun = {
  id: string;
  folder: string;
  session: string;
  title: string;
  startedAt: number;
  hasChanged: boolean;
  isCardless?: boolean;
  watched: Watched;
  scope:
    | ({ kind: "folder" } & Snapshot)
    | { kind: "touched" | "partial"; files: Record<string, Touched>; inodes: Record<string, number> };
};

export const overlaps = (one: string, other: string, separator = sep) =>
  one === other || one.startsWith(`${other}${separator}`) || other.startsWith(`${one}${separator}`);

const EMPTY: History = { runs: [], undone: [], notes: [], coverage: { kind: "whole" }, recorded: 0 };

export function openHistory(store: string) {
  const repository = openRepository(store);
  const file = join(store, "history.json");
  const openDirectory = join(store, "open");
  const hidden = dirname(dirname(store));
  const moving = join(store, "moving");

  const openFile = (id: string) => join(openDirectory, `${id}.json`);
  const openLock = (id: string) => join(openDirectory, `${id}.lock`);
  const openIndex = (id: string) => join(openDirectory, `${id}.index`);

  async function keepIndex(id: string) {
    const index = join(repository.directory, "index");
    const { atime, mtime } = await stat(index);
    await copyFile(index, openIndex(id));
    await utimes(openIndex(id), atime, mtime);
  }

  function touchedSince(folder: string, files: Record<string, Touched>) {
    return Object.keys(files).filter((path) => {
      const before = files[path]!;
      const full = join(folder, path);
      if (before.kind === "unkept") return before.signature !== signatureOf(full);
      const { state } = readState(full);
      return !isStorable(state) || !isSameState(before, state);
    });
  }

  async function changedNow({ id, folder, scope }: OpenRun, milliseconds: number) {
    if (scope.kind !== "folder") return touchedSince(folder, scope.files);
    const { workTree, prefix } = scope;
    const paths = prefix ? [`:(literal)${prefix}`] : [];
    const args = ["ls-files", "-z", "--modified", "--others", "--exclude-standard", "--", ...paths];
    const at = { workTree, index: openIndex(id), excludes: await userExcludes(workTree), milliseconds };
    return (await repository.text(args, at))
      .split("\0")
      .filter((path) => path.startsWith(prefix) && !`/${path}`.includes("/node_modules/"))
      .filter((path) => path !== "" && !path.endsWith("/") && !join(workTree, path).startsWith(`${hidden}/`))
      .map((path) => path.slice(prefix.length));
  }

  async function replace(path: string, content: unknown) {
    const temporary = `${path}.${crypto.randomUUID()}.tmp`;
    await writeFile(temporary, JSON.stringify(content), { mode: 0o600 });
    await rename(temporary, path);
  }

  async function read(): Promise<History> {
    const content = await readIfPresent(file);
    if (content === undefined) return structuredClone(EMPTY);
    const history = JSON.parse(content) as History;
    history.undone = history.undone.filter((one) => Array.isArray(one.files));
    return history;
  }

  async function write(history: History) {
    const runs = [...history.runs, ...history.undone.map((one) => one.run)];
    await repository.keep("history", blobsIn(runs.flatMap((run) => run.changes)));
    await replace(file, history);
  }

  async function saveOpen(run: OpenRun) {
    if (run.scope.kind === "folder") await repository.keepTree(`open-${run.id}`, run.scope.tree);
    else {
      const blobs = Object.values(run.scope.files).flatMap((state) => ("blob" in state ? [state.blob] : []));
      await repository.keep(`open-${run.id}`, blobs);
    }
    await replace(openFile(run.id), run);
  }

  async function forget(id: string) {
    await rm(openFile(id), { force: true });
    await rm(openIndex(id), { force: true });
    if (!isHeld(openLock(id))) await rm(openLock(id), { force: true });
    await repository.release(`open-${id}`);
  }

  async function openRuns() {
    const names = await readdir(openDirectory).catch(() => []);
    const found = names.filter((name) => name.endsWith(".json"));
    const runs = await Promise.all(
      found.map(async (name) => JSON.parse(await readFile(join(openDirectory, name), "utf8")) as OpenRun),
    );
    return runs.map((run) => ({ run, isAlive: isHeld(openLock(run.id)) }));
  }

  async function lock() {
    await repository.create();
    await mkdir(openDirectory, { recursive: true, mode: 0o700 });
    return waitForLock(join(store, "lock"));
  }

  async function inodesAtStart({ id, scope }: OpenRun, paths: string[]) {
    if (scope.kind !== "folder") return new Map(Object.entries(scope.inodes));
    if (paths.length === 0) return new Map<string, number>();
    const at = { workTree: scope.workTree, index: openIndex(id) };
    const under = scope.prefix ? [`:(literal)${scope.prefix}`] : [];
    const chunks = (await repository.text(["ls-files", "-z", "--debug", "--", ...under], at)).split("\0");
    return new Map(
      chunks.slice(1).map((chunk, index) => {
        const path = chunks[index]!.split("\n").at(-1)!.slice(scope.prefix.length);
        return [path, Number(/ino: (\d+)/.exec(chunk)![1])];
      }),
    );
  }

  return {
    store,
    hidden,
    moving,
    repository,
    read,
    write,
    saveOpen,
    forget,
    openRuns,
    openLock,
    lock,
    keepIndex,
    stamp: (edge: Edge) => stamp(store, edge),
    async noteStrangers(open: OpenRun, { milliseconds }: Limits) {
      const deadline = performance.now() + milliseconds;
      try {
        noteStrangers(open.watched, open.folder, await changedNow(open, milliseconds));
      } catch (error) {
        if (performance.now() < deadline) throw error;
        open.watched.isUnsure = true;
      }
    },
    async close(history: History, open: OpenRun, { limits, isInterrupted = false }: Closing) {
      if (!open.hasChanged) {
        await forget(open.id);
        return undefined;
      }
      const measuring = { hidden, limits, isInterrupted, inodesAtStart };
      const { changes, skipped } = await measure(repository, open, measuring);
      const others = await openRuns();
      const isShared =
        history.runs.some((run) => run.endedAt > open.startedAt) ||
        others.some((other) => other.isAlive && other.run.id !== open.id && other.run.hasChanged);
      const reach: Run["reach"] = open.scope.kind === "partial" ? "partial" : "usual";
      let saved: Run | undefined;
      if (holdsSomething({ changes, skipped, reach })) {
        const { id, folder, session, title, startedAt } = open;
        saved = {
          id,
          folder,
          session,
          title,
          startedAt,
          endedAt: Date.now(),
          changes,
          skipped,
          isShared,
          isInterrupted,
          reach,
        };
        history.runs = [...history.runs, saved].slice(-MOST_RUNS);
        history.recorded++;
        await write(history);
      }
      const hasNeighbors = others.some(
        (other) => other.isAlive && other.run.id !== open.id && overlaps(other.run.folder, open.folder),
      );
      await forget(open.id);
      const isIdle = others.every((other) => !other.isAlive || other.run.id === open.id);
      if (isIdle && history.recorded % CLEAN_EVERY === 0 && history.recorded > 0) repository.cleanInBackground();
      return saved && { run: saved, hasNeighbors };
    },
  };
}

export type UndoHistory = ReturnType<typeof openHistory>;
