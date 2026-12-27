import { lstatSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { tryLockRemovedOnRelease } from "~/support/lock.ts";
import { messageOf } from "~/support/message-of.ts";
import { finishMoves } from "~/undo/aside.ts";
import { type ChangedFiles, changedFiles } from "~/undo/changed-files.ts";
import { isStorable, readState, realPathOf, signatureOf } from "~/undo/file-state.ts";
import { isIgnored } from "~/undo/ignored.ts";
import { type History, type OpenRun, openHistory, type UndoHistory } from "~/undo/history.ts";
import { isStillKept, removeOldKept } from "~/undo/kept.ts";
import { isGitInstalled } from "~/undo/repository.ts";
import { coversWholeFolder, type Limits, LIMITS, takeSnapshot } from "~/undo/snapshot.ts";
import { watchedFrom } from "~/undo/watch.ts";

export type RecorderOptions = {
  store: string;
  folder: string;
  session: string;
  isGlobal: boolean;
  warn: (message: string) => void;
  limits?: Limits;
};

type Open = { run: OpenRun; lock: Disposable };

type State =
  | { kind: "closed"; keys: Set<string> }
  | ({ kind: "quiet" } & Open)
  | ({ kind: "working"; keys: Set<string>; since: number } & Open);

async function expire(history: UndoHistory, store: string, record: History) {
  await removeOldKept(store, new Set(record.undone.flatMap((step) => step.files.map((file) => file.from))));
  const undone = record.undone.flatMap((step) => {
    const files = step.files.filter((file) => isStillKept(store, file.from));
    return step.files.length > 0 && files.length === 0 ? [] : [{ ...step, files }];
  });
  if (JSON.stringify(undone) === JSON.stringify(record.undone)) return;
  record.undone = undone;
  await history.write(record);
}

export async function recover(history: UndoHistory, record: History, limits: Limits = LIMITS) {
  finishMoves(history.moving);
  for (const { run, isAlive } of await history.openRuns()) {
    if (isAlive) continue;
    await history.close(record, run, { limits, isInterrupted: true }).catch(() => history.forget(run.id));
  }
}

export function createRecorder(options: RecorderOptions) {
  const { store, folder, session, isGlobal, warn, limits = LIMITS } = options;
  const history = openHistory(store);
  const isWhole = !isGlobal && coversWholeFolder(folder);
  let isOpen = false;
  let state: State = { kind: "closed", keys: new Set() };
  let queue: Promise<void> = Promise.resolve();
  let isWarned = false;
  let isDirty = false;
  let isResumed = false;
  let closed: (ChangedFiles | undefined)[] = [];

  function complain(error: unknown) {
    const problem = messageOf(error);
    if (!isWarned) warn(`The snapshot for undo failed: ${problem}`);
    isWarned = true;
    return problem;
  }

  function queued(step: () => Promise<void>) {
    queue = queue.then(async () => {
      if (!isGitInstalled()) return;
      try {
        using _lock = await history.lock();
        try {
          await step();
        } catch (error) {
          const problem = complain(error);
          await history.write({ ...(await history.read()), problem });
        }
      } catch (error) {
        complain(error);
      }
    });
    return queue;
  }

  async function scopeNow(record: History, id: string): Promise<OpenRun["scope"]> {
    const touched = (kind: "touched" | "partial" = "touched"): OpenRun["scope"] => ({ kind, files: {}, inodes: {} });
    if (!isWhole || record.coverage.kind === "tooBig") return touched();
    const taken = await takeSnapshot(history.repository, { folder, hidden: history.hidden, limits });
    if (taken.kind === "taken") {
      await history.keepIndex(id);
      return { kind: "folder", ...taken.snapshot };
    }
    if (record.runs.length + record.undone.length > 0) return touched("partial");
    await history.repository.remove();
    await history.repository.create();
    record.runs = [];
    record.undone = record.undone.map((step) => ({ ...step, run: { ...step.run, changes: [], skipped: [] } }));
    record.coverage = { kind: "tooBig", isSaid: false };
    await history.write(record);
    return touched();
  }

  function closeSpan(open: State & { kind: "working" }) {
    try {
      open.run.watched.spans.push([open.since, history.stamp("end")]);
    } catch (error) {
      complain(error);
    }
    state = { kind: "quiet", run: open.run, lock: open.lock };
  }

  function release(key: string) {
    if (state.kind === "quiet") return;
    if (state.keys.delete(key) && state.kind === "working" && state.keys.size === 0) closeSpan(state);
  }

  async function finish() {
    if (state.kind === "closed") return;
    const { run, lock } = state;
    const keys = state.kind === "working" ? state.keys : new Set<string>();
    if (state.kind === "working") closeSpan(state);
    state = { kind: "closed", keys };
    using _lock = lock;
    const saved = await history.close(await history.read(), run, { limits });
    if (!run.hasChanged) return undefined;
    const isListed = saved && run.scope.kind === "folder" && !run.isCardless;
    return { files: isListed ? changedFiles(saved.run, saved) : undefined };
  }

  async function open(record: History, title: string) {
    const id = `${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}`;
    const lock = tryLockRemovedOnRelease(history.openLock(id));
    if (!lock) throw new Error("The new run is already taken");
    try {
      const watched = watchedFrom(history.stamp("start"));
      const scope = await scopeNow(record, id);
      const run: OpenRun = { id, folder, session, title, startedAt: Date.now(), hasChanged: false, watched, scope };
      return { run, lock };
    } catch (error) {
      lock[Symbol.dispose]();
      throw error;
    }
  }

  function start(title: string) {
    isOpen = true;
    return queued(async () => {
      await finish();
      const record = await history.read();
      await recover(history, record, limits);
      await expire(history, store, record);
      const { run, lock } = await open(record, title);
      const keys = state.kind === "closed" ? state.keys : new Set<string>();
      run.hasChanged = keys.size > 0;
      if (keys.size > 0) run.isCardless = true;
      await history.saveOpen(run).catch((error: unknown) => {
        lock[Symbol.dispose]();
        throw error;
      });
      state =
        keys.size > 0 ? { kind: "working", run, lock, keys, since: run.watched.began } : { kind: "quiet", run, lock };
      if (record.problem !== undefined) await history.write({ ...(await history.read()), problem: undefined });
    });
  }

  async function note(run: OpenRun, path: string) {
    if (run.scope.kind === "folder") return;
    const inFolder = relative(folder, realPathOf(path));
    if (!inFolder || inFolder === ".." || inFolder.startsWith(`..${sep}`) || isAbsolute(inFolder)) return;
    if (inFolder in run.scope.files) return;
    const found = readState(join(folder, inFolder));
    const isHidden = await isIgnored(history.repository, folder, inFolder).catch(() => true);
    if (isHidden || !isStorable(found.state)) {
      run.scope.files[inFolder] = { kind: "unkept", signature: signatureOf(join(folder, inFolder)) };
      return;
    }
    if ("content" in found && found.content) await history.repository.save(found.content);
    run.scope.files[inFolder] = found.state;
    const stats = lstatSync(join(folder, inFolder), { throwIfNoEntry: false });
    if (stats) run.scope.inodes[inFolder] = stats.ino % 2 ** 32;
  }

  function openSpan(key: string, path?: string) {
    return queued(async () => {
      if (state.kind === "closed") return;
      const { run, lock } = state;
      if (path !== undefined) await note(run, path);
      run.hasChanged = true;
      if (isResumed) run.isCardless = true;
      await history.saveOpen(run);
      if (state.kind === "working") return void state.keys.add(key);
      await history.noteStrangers(run, limits);
      state = { kind: "working", run, lock, keys: new Set([key]), since: history.stamp("start") };
    });
  }

  function end() {
    if (!isOpen) return queue;
    isOpen = false;
    const kept = closed;
    return queued(async () => {
      const ended = await finish();
      if (ended) kept.push(ended.files);
    });
  }

  function forget() {
    closed = [];
    isResumed = false;
    if (!isOpen) isDirty = false;
  }

  return {
    isOpen: () => isOpen,
    isDirty: () => isDirty,
    begin: start,
    forget,
    resumed: () => void (isResumed = true),
    async take() {
      const turn = closed;
      const ending = end();
      forget();
      await ending;
      return turn.length === 1 ? turn[0] : undefined;
    },
    async beforeChange(title: string, path?: string, key = "change") {
      isDirty = true;
      if (!isOpen) void start(title);
      await openSpan(key, path);
    },
    afterChange: release,
    async working(key: string) {
      if (isOpen) {
        isDirty = true;
        await openSpan(key);
      }
      return () => release(key);
    },
    end,
  };
}

export type Recorder = ReturnType<typeof createRecorder>;
