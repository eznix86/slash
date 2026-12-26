import { afterEach, beforeEach, expect, setSystemTime, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { chooseSession } from "~/sessions/choose-session.ts";

let sessions: string;
beforeEach(async () => {
  sessions = await mkdtemp(join(tmpdir(), "pi-sessions-"));
});
afterEach(async () => {
  setSystemTime();
  await rm(sessions, { recursive: true, force: true });
});

async function start(startNew: boolean) {
  const session = await chooseSession(
    { kind: "folder", cwd: "/work", sessions, lockFile: "" },
    { kind: startNew ? "new" : "current" },
  );
  if (session.kind === "busy") throw new Error(`Busy: ${session.path}`);
  using _held = session;
  await mkdir(session.path, { recursive: true });
  return basename(session.path);
}

test("a new session sorts after the newest one when the clock moved back", async () => {
  setSystemTime(new Date("2030-05-05T10:00:00.000Z"));
  const before = await start(true);
  setSystemTime(new Date("2030-05-05T09:00:00.000Z"));
  const after = await start(true);
  expect(after > before).toBe(true);
  expect(after).toBe("2030-05-05T10-00-00-001Z");
  expect(await start(false)).toBe(after);
});

test("two new sessions in the same millisecond are two sessions, in order", async () => {
  setSystemTime(new Date("2030-05-05T10:00:00.000Z"));
  expect([await start(true), await start(true)]).toEqual(["2030-05-05T10-00-00-000Z", "2030-05-05T10-00-00-001Z"]);
});
