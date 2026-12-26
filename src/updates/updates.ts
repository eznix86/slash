import { dirname, join } from "node:path";
import { underHome } from "~/config/home.ts";
import { tryLock } from "~/support/lock.ts";
import { install, type Program, removeAbandoned, versionOf } from "~/updates/install.ts";
import { type Downloading, releasedVersions, type Sources } from "~/updates/releases.ts";
import { readState, saveState, type UpdateState } from "~/updates/state.ts";
import { isNewer, newestFor } from "~/updates/version.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

export type Updating = { program: Program; directory: string; sources: Sources; now: () => number };

export type Outcome =
  { kind: "newest"; version: string } | { kind: "installed"; version: string } | { kind: "out"; version: string };

export type Notice = { kind: "ready"; version: string } | { kind: "out"; version: string };

type Checking = {
  installs: boolean;
  signal: AbortSignal;
  downloading: (version: string, share: number | undefined) => void;
};

async function check(updating: Updating, { installs, signal, downloading }: Checking): Promise<Outcome> {
  const { program, directory, sources } = updating;
  const present = program.isReplaced() ? await versionOf(program.path, signal) : program.version;
  if (present === undefined) throw new Error(`${underHome(program.path)} does not start, so it was left as it is.`);
  const newest = newestFor(present, await releasedVersions(sources, signal));
  if (newest === undefined || !isNewer(newest, present)) {
    return { kind: isNewer(present, program.version) ? "installed" : "newest", version: present };
  }
  if (!installs) return { kind: "out", version: newest };
  const progress: Downloading = (share) => downloading(newest, share);
  progress(undefined);
  await install({ program, directory, sources, version: newest, replaced: present, signal, downloading: progress });
  return { kind: "installed", version: newest };
}

function found(outcome: Outcome): UpdateState {
  const { kind, version } = outcome;
  return kind === "installed" ? { installed: version, newest: version } : { newest: version };
}

const lockFile = (directory: string) => join(directory, "updates.lock");

export async function updateNow(updating: Updating, how: Pick<Checking, "signal" | "downloading">) {
  let lock: Disposable | undefined;
  while (!(lock = tryLock(lockFile(updating.directory)))) {
    how.signal.throwIfAborted();
    await Bun.sleep(50);
  }
  using _lock = lock;
  const outcome = await check(updating, { ...how, installs: true });
  await saveState(updating.directory, { ...found(outcome), checkedAt: updating.now() });
  return outcome;
}

function isDue({ checkedAt }: UpdateState, now: number) {
  return checkedAt === undefined || now - checkedAt >= DAY_MS || checkedAt > now;
}

async function checkIfDue(updating: Updating, installs: boolean, signal: AbortSignal) {
  const { directory, now } = updating;
  using lock = tryLock(lockFile(directory));
  if (!lock || !isDue(await readState(directory), now())) return;
  await removeAbandoned(dirname(updating.program.path));
  let outcome: Outcome | undefined;
  try {
    outcome = await check(updating, { installs, signal, downloading: () => {} });
  } finally {
    if (!signal.aborted) await saveState(directory, { ...(outcome && found(outcome)), checkedAt: now() });
  }
}

export function noticeFrom({ installed, newest }: UpdateState, program: Program, mode: "automatic" | "tell") {
  const isReady = installed !== undefined && isNewer(installed, program.version) && program.isReplaced();
  if (isReady) return { kind: "ready", version: installed } satisfies Notice;
  const isOffered = newest !== undefined && newestFor(program.version, [newest]) === newest;
  if (mode === "tell" && isOffered && isNewer(newest, program.version)) {
    return { kind: "out", version: newest } satisfies Notice;
  }
  return undefined;
}

export async function dailyCheck(updating: Updating, mode: "automatic" | "tell", signal: AbortSignal) {
  await checkIfDue(updating, mode === "automatic", signal).catch(() => {});
  return noticeFrom(await readState(updating.directory), updating.program, mode);
}
