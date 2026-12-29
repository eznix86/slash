import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { markStartedInBackground } from "~/sessions/background-sessions.ts";
import { shellStart, type Tab } from "~/sessions/tab.ts";
import { giveToTab, tabSessions, takeForTab } from "~/sessions/tab-sessions.ts";
import * as summaries from "~/sessions/session-summary.ts";
import { fauxSession } from "~test/support/faux-session.ts";

let sessions: string;
beforeEach(async () => {
  sessions = await mkdtemp(join(tmpdir(), "tabs-"));
});
afterEach(() => rm(sessions, { recursive: true, force: true }));

const place = () => ({ kind: "folder" as const, cwd: "/nowhere/someone", sessions, lockFile: "" });

const living = (name: string): Tab => ({ name, machine: hostname(), shell: { pid: process.pid, start: "" } });
const gone = (name: string): Tab => ({ name, machine: hostname(), shell: { pid: 99_999_999, start: "1" } });
const elsewhere = (name: string): Tab => ({ name, machine: "another", shell: { pid: 99_999_999, start: "1" } });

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

test("a shell that still runs is the same tab, whatever name the machine has now", async () => {
  const shell = { pid: process.pid, start: shellStart(process.pid) };
  const before: Tab = { name: "one", machine: "old-name.local", shell };
  await giveToTab(sessions, before, "2000-01-01T00-00-00-000Z");
  const now = { ...before, machine: "new-name.local" };
  const later = Date.now() + 13 * 60 * 60 * 1000;
  const real = Date.now;
  Date.now = () => later;
  try {
    expect(tabSessions(sessions, now).mine).toBe("2000-01-01T00-00-00-000Z");
    expect([...tabSessions(sessions, living("two")).others]).toEqual(["2000-01-01T00-00-00-000Z"]);
  } finally {
    Date.now = real;
  }
});

test("a new tab takes a session that left the background for a tab", async () => {
  await fauxSession(sessions, "2000-01-01T00-00-00-000Z", "mine");
  await giveToTab(sessions, gone("one"), "2000-01-01T00-00-00-000Z");
  markStartedInBackground(join(sessions, "2000-01-01T00-00-00-000Z"));
  await Bun.write(join(sessions, "current"), "none");
  expect((await takeForTab(place(), living("two"), "current")).continues).toBe("mine");
});

test("a new tab reads the current session alone when it is free", async () => {
  for (const day of ["01", "02", "03"]) await fauxSession(sessions, `2000-01-${day}T00-00-00-000Z`, day);
  const read = spyOn(summaries, "summarizeSession");
  try {
    expect((await takeForTab(place(), living("one"), "current")).continues).toBe("03");
    expect(read.mock.calls).toHaveLength(1);
  } finally {
    read.mockRestore();
  }
});
