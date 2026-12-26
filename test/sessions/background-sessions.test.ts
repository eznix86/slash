import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { markStartedInBackground } from "~/sessions/background-sessions.ts";
import { forgetSessionIfCurrent, NO_SESSION, saveCurrentSession } from "~/sessions/current-session.ts";

const [OLD, BACKGROUND, NEWEST] = [1, 2, 3].map((day) => `2030-01-0${day}T00-00-00-000Z`) as [string, string, string];
let sessions: string;
beforeEach(async () => {
  sessions = await mkdtemp(join(tmpdir(), "pi-background-"));
});
afterEach(() => rm(sessions, { recursive: true, force: true }));

async function created(...ids: string[]) {
  for (const id of ids) await mkdir(join(sessions, id));
  if (ids.includes(BACKGROUND)) markStartedInBackground(join(sessions, BACKGROUND));
}

async function deleteCurrent(id: string) {
  saveCurrentSession(sessions, id);
  await rm(join(sessions, id), { recursive: true });
  forgetSessionIfCurrent(sessions, id);
  return readFile(join(sessions, "current"), "utf8");
}

test("after the current session is deleted, the newest one that did not start in the background is current", async () => {
  await created(OLD, BACKGROUND, NEWEST);
  expect(await deleteCurrent(NEWEST)).toBe(OLD);
});

test("with only background sessions left, none is current", async () => {
  await created(BACKGROUND, NEWEST);
  expect(await deleteCurrent(NEWEST)).toBe(NO_SESSION);
});
