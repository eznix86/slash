import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { markStartedInBackground } from "~/sessions/background-sessions.ts";
import type { Tab } from "~/sessions/tab.ts";
import { giveToTab, tabSessions, takeForTab } from "~/sessions/tab-sessions.ts";
import { ROOT_CONVERSATION_ID } from "~/support/session-log.ts";

let sessions: string;
beforeEach(async () => {
  sessions = await mkdtemp(join(tmpdir(), "tabs-"));
});
afterEach(() => rm(sessions, { recursive: true, force: true }));

async function fauxSession(directory: string, id: string, said: string) {
  const value = { kind: "pi.user", id: 2, conversationId: ROOT_CONVERSATION_ID, model: [{ content: said }] };
  await Bun.write(join(directory, id, "main.jsonl"), `${JSON.stringify({ writes: [{ value }] })}\n`);
}

const place = () => ({ kind: "folder" as const, cwd: "/nowhere/someone", sessions, lockFile: "" });

const living = (name: string): Tab => ({ name, machine: hostname(), shell: { pid: process.pid, start: "" } });
const gone = (name: string): Tab => ({ name, machine: hostname(), shell: { pid: 99_999_999, start: "1" } });
const elsewhere = (name: string): Tab => ({ name, machine: "another", shell: { pid: 1, start: "1" } });

test("tabs that ask at the same moment get different sessions", async () => {
  await fauxSession(sessions, "2000-01-01T00-00-00-000Z", "earlier");
  const taken = await Promise.all(["one", "two", "three"].map((name) => takeForTab(place(), living(name), "current")));
  expect(new Set(taken.map(({ id }) => id)).size).toBe(3);
  expect(taken.filter(({ continues }) => continues === "earlier")).toHaveLength(1);
});

test("a tab keeps its session, and a taken one is no longer saved for the tab that had it", async () => {
  await fauxSession(sessions, "2000-01-01T00-00-00-000Z", "earlier");
  const { id } = await takeForTab(place(), living("one"), "current");
  expect(await takeForTab(place(), living("one"), "current")).toEqual({ id });
  await giveToTab(sessions, living("two"), id);
  expect(tabSessions(sessions, living("one")).mine).toBeUndefined();
  expect(tabSessions(sessions, living("two")).mine).toBe(id);
  expect((await stat(join(sessions, "tabs.json"))).mode & 0o777).toBe(0o600);
});

test("the sessions of a shell that is gone are free", async () => {
  await giveToTab(sessions, gone("one"), "2000-01-01T00-00-00-000Z");
  expect([...tabSessions(sessions, living("two")).others]).toEqual([]);
});

test("a tab of another machine is kept for 12 hours without use", async () => {
  await giveToTab(sessions, elsewhere("one"), "2000-01-01T00-00-00-000Z");
  const held = () => tabSessions(sessions, living("two")).others.size;
  expect(held()).toBe(1);
  const later = Date.now() + 13 * 60 * 60 * 1000;
  const real = Date.now;
  Date.now = () => later;
  try {
    expect(held()).toBe(0);
  } finally {
    Date.now = real;
  }
});

test("a new tab leaves a session that went to the background", async () => {
  await fauxSession(sessions, "2000-01-01T00-00-00-000Z", "mine");
  await fauxSession(sessions, "2000-01-02T00-00-00-000Z", "sent away");
  markStartedInBackground(join(sessions, "2000-01-02T00-00-00-000Z"));
  await Bun.write(join(sessions, "current"), "none");
  expect((await takeForTab(place(), living("one"), "current")).continues).toBe("mine");
});

test("a new session in a tab is one that no tab has", async () => {
  await mkdir(join(sessions, "2000-01-01T00-00-00-000Z"));
  const one = await takeForTab(place(), living("one"), "new");
  const two = await takeForTab(place(), living("two"), "new");
  expect(one.id).not.toBe(two.id);
});
