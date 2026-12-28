import { afterEach, beforeEach, expect, setSystemTime, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { chooseSession, type SessionPick } from "~/sessions/choose-session.ts";
import { NO_SESSION, saveCurrentSession } from "~/sessions/current-session.ts";
import { deleteSession } from "~/sessions/delete-session.ts";
import { sessionIds } from "~/sessions/session-ids.ts";
import { tryLockSession } from "~/sessions/session-lock.ts";
import { tryLock, tryLockRemovedOnRelease, tryShare } from "~/support/lock.ts";
import { finished } from "~test/support/project.ts";

const NOON = "2030-05-05T10-00-00-000Z";
let sessions: string;
beforeEach(async () => {
  sessions = await mkdtemp(join(tmpdir(), "pi-locks-"));
  setSystemTime(new Date("2030-05-05T10:00:00.000Z"));
});
afterEach(async () => {
  setSystemTime();
  await rm(sessions, { recursive: true, force: true });
});

async function choose(kind: Exclude<SessionPick["kind"], "named" | "tab">) {
  const choice = await chooseSession({ kind: "folder", cwd: "/work", sessions, lockFile: "" }, { kind });
  if (choice.kind === "busy") throw new Error(`Busy: ${choice.path}`);
  return choice;
}

async function started(kind: Exclude<SessionPick["kind"], "named" | "tab">) {
  using choice = await choose(kind);
  await mkdir(choice.path, { recursive: true });
  return { id: basename(choice.path), becomesCurrent: choice.becomesCurrent };
}

const current = () => readFile(join(sessions, "current"), "utf8");

test("two new sessions held in the same millisecond are two, and their locks leave with them", async () => {
  {
    using one = await choose("new");
    using two = await choose("new");
    expect([one, two].map(({ path }) => basename(path))).toEqual([NOON, "2030-05-05T10-00-00-001Z"]);
    expect((await readdir(sessions)).sort()).toEqual([`${NOON}.lock`, "2030-05-05T10-00-00-001Z.lock"]);
    expect(sessionIds(sessions)).toEqual([]);
  }
  expect(await readdir(sessions)).toEqual([]);
});

test("a held current session is busy, and no other session is started instead", async () => {
  await started("new");
  using _holder = await choose("current");
  await expect(choose("current")).rejects.toThrow(`Busy: ${join(sessions, NOON)}`);
});

test("no current session starts a new one", async () => {
  await started("new");
  await saveCurrentSession(sessions, NO_SESSION);
  expect((await started("current")).id).toBe("2030-05-05T10-00-00-001Z");
});

test("a session started aside keeps the newest one current", async () => {
  const first = await started("new");
  const aside = await started("aside");
  expect(aside.becomesCurrent).toBe(false);
  expect(await current()).toBe(first.id);
  expect((await started("current")).id).toBe(first.id);
});

test("a session started aside in an empty folder leaves no current session", async () => {
  const aside = await started("aside");
  expect(await current()).toBe(NO_SESSION);
  expect((await started("current")).id > aside.id).toBe(true);
});

test("a session started aside does not inherit a choice that is gone", async () => {
  const first = await started("new");
  await saveCurrentSession(sessions, "2000-01-01T00-00-00-000Z");
  await started("aside");
  expect(await current()).toBe(first.id);
});

test("shared locks live side by side and keep an exclusive one out, both ways", () => {
  const path = join(sessions, "run.lock");
  {
    using one = tryShare(path);
    using two = tryShare(path);
    expect([one, two]).not.toContain(undefined);
    expect(tryLock(path)).toBeUndefined();
  }
  using old = tryLock(path);
  expect(old).toBeDefined();
  expect(tryShare(path)).toBeUndefined();
});

test("a lock removed on release is never held twice, however the processes race", async () => {
  const worker = join(import.meta.dir, "..", "support", "lock-worker.ts");
  const paths = [join(sessions, "a.lock"), join(sessions, "inside")];
  const workers = Array.from({ length: 4 }, () =>
    Bun.spawn([process.execPath, worker, ...paths], { stdout: "pipe", stderr: "pipe" }),
  );
  const results = await Promise.all(workers.map(finished));
  expect(results.map(({ exitCode, stderr }) => [exitCode, stderr])).toEqual(workers.map(() => [0, ""]));
  expect(results.reduce((sum, { stdout }) => sum + Number(stdout), 0)).toBeGreaterThan(100);
});

test("a lock file left by a killed run is taken and then removed", async () => {
  const path = join(sessions, "a.lock");
  await writeFile(path, "");
  {
    using lock = tryLockRemovedOnRelease(path);
    expect(lock).toBeDefined();
  }
  expect(existsSync(path)).toBe(false);
});

test("a deletion leaves alone the files that another one is still removing", async () => {
  const [going, other] = [(await started("new")).id, (await started("new")).id];
  const hidden = join(sessions, `.deleted-${going}`);
  await rename(join(sessions, going), hidden);
  const place = { kind: "folder", cwd: "/work", sessions, lockFile: join(sessions, "run.lock") } as const;
  {
    using _deleting = tryLockSession(sessions, going);
    expect(deleteSession(place, other)).toEqual({ kind: "deleted" });
    expect(existsSync(hidden)).toBe(true);
  }
  const third = (await started("new")).id;
  expect(deleteSession(place, third)).toEqual({ kind: "deleted" });
  expect(existsSync(hidden)).toBe(false);
});
