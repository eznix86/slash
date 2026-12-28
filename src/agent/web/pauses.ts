import { rename, writeFile } from "node:fs/promises";
import type { Clock } from "~/support/clock.ts";
import { readIfPresent } from "~/support/files.ts";
import { isRecord } from "~/support/guards.ts";
import { waitForLock } from "~/support/lock.ts";
import { parsedJson } from "~/support/parsed-json.ts";

const MINUTE = 60_000;
const LENGTHS = {
  limit: { first: 10 * MINUTE, longest: 6 * 60 * MINUTE },
  down: { first: MINUTE, longest: 30 * MINUTE },
};

export type Pause =
  { why: keyof typeof LENGTHS; until: number; failures: number; at: number } | { why: "key"; hash: string };

type Stored = Record<string, Pause>;

type Storage = { read: () => Promise<Stored>; change: (edit: (stored: Stored) => boolean) => Promise<void> };

type Failure = { why: "key"; key: string } | { why: keyof typeof LENGTHS; startedAt: number; retryMs?: number };

export type Pauses = ReturnType<typeof pausesIn>;

const hashOf = (key: string) => new Bun.CryptoHasher("sha256").update(key).digest("hex");

export function isResting(pause: Pause, now: number, key: string | undefined) {
  if (pause.why !== "key") return pause.until > now;
  return key !== undefined && pause.hash === hashOf(key);
}

export function pauseWords(pause: Pause, now: number) {
  if (pause.why === "key") return "key refused";
  const minutes = Math.ceil((pause.until - now) / MINUTE);
  const wait = minutes < 60 ? `${minutes} min` : `${Math.ceil(minutes / 60)} h`;
  return `${pause.why === "limit" ? "limit reached" : "not reachable"}, again in ${wait}`;
}

function pausesIn({ read, change }: Storage, clock: Clock) {
  return {
    all: read,
    failed: (id: string, failure: Failure) =>
      change((stored) => {
        if (failure.why === "key") {
          stored[id] = { why: "key", hash: hashOf(failure.key) };
          return true;
        }
        const { why, startedAt, retryMs } = failure;
        const previous = stored[id]?.why === "key" ? undefined : stored[id];
        if (previous && previous.at > startedAt) return false;
        const failures = (previous?.failures ?? 0) + 1;
        const { first, longest } = LENGTHS[why];
        const length = retryMs ?? Math.min(first * 2 ** (failures - 1), longest);
        const at = clock.now();
        stored[id] = { why, failures, at, until: at + length };
        return true;
      }),
    lift: (id: string) => change((stored) => id in stored && delete stored[id]),
  };
}

export function memoryPauses(clock: Clock) {
  const stored: Stored = {};
  return pausesIn({ read: async () => ({ ...stored }), change: async (edit) => void edit(stored) }, clock);
}

export function filePauses(path: string, lockPath: string, clock: Clock) {
  async function read(): Promise<Stored> {
    const stored = parsedJson((await readIfPresent(path).catch(() => undefined)) ?? "");
    if (!isRecord(stored)) return {};
    return Object.fromEntries(Object.entries(stored).filter((entry): entry is [string, Pause] => isPause(entry[1])));
  }
  async function change(edit: (stored: Stored) => boolean) {
    using _lock = await waitForLock(lockPath);
    const stored = await read();
    if (!edit(stored)) return;
    const temporary = `${path}.${process.pid}.tmp`;
    await writeFile(temporary, JSON.stringify(stored, null, 2), { mode: 0o600 });
    await rename(temporary, path);
  }
  return pausesIn({ read, change }, clock);
}

function isPause(value: unknown) {
  if (!isRecord(value)) return false;
  if (value.why === "key") return typeof value.hash === "string";
  const isTimed = [value.until, value.failures, value.at].every((one) => typeof one === "number");
  return (value.why === "limit" || value.why === "down") && isTimed;
}
