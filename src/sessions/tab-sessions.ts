import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startedInBackground } from "~/sessions/background-sessions.ts";
import { currentSessionNow } from "~/sessions/current-session.ts";
import { listSessions } from "~/sessions/list-sessions.ts";
import type { Place } from "~/sessions/place.ts";
import { sessionIdAfter, sessionIds } from "~/sessions/session-ids.ts";
import { isSessionRunning } from "~/sessions/session-lock.ts";
import { isSameTab, livingTabs, type SeenTab, type Tab } from "~/sessions/tab.ts";
import { isRecord, isText } from "~/support/guards.ts";
import { waitForLockRemovedOnRelease } from "~/support/lock.ts";

type Entry = SeenTab & { session?: string };

const tabsFile = (directory: string) => join(directory, "tabs.json");

function isEntry(value: unknown): value is Entry {
  if (!isRecord(value) || !isRecord(value.shell)) return false;
  const { name, machine, used, session, shell } = value;
  return (
    isText(name) &&
    isText(machine) &&
    typeof used === "number" &&
    (session === undefined || isText(session)) &&
    typeof shell.pid === "number" &&
    isText(shell.start)
  );
}

function savedTabs(directory: string): Entry[] {
  try {
    const saved: unknown = JSON.parse(readFileSync(tabsFile(directory), "utf8"));
    return Array.isArray(saved) ? saved.filter(isEntry) : [];
  } catch {
    return [];
  }
}

export function tabSessions(directory: string, tab: Tab | undefined) {
  const living = livingTabs(savedTabs(directory));
  const isMine = (entry: Entry) => tab !== undefined && isSameTab(entry, tab);
  return {
    mine: living.find(isMine)?.session,
    others: new Set(living.filter((entry) => !isMine(entry)).flatMap((entry) => entry.session ?? [])),
  };
}

export function sessionOfTab(directory: string, tab: Tab | undefined) {
  const ids = sessionIds(directory);
  const { mine } = tabSessions(directory, tab);
  return mine !== undefined && ids.includes(mine) ? mine : currentSessionNow(directory, ids);
}

async function changeTabs<T>(directory: string, tab: Tab, choose: () => Promise<T & { id: string }>) {
  using _lock = await waitForLockRemovedOnRelease(join(directory, "tabs.lock"));
  const chosen = await choose();
  const others = livingTabs(savedTabs(directory))
    .filter((entry) => !isSameTab(entry, tab))
    .map((entry) => (entry.session === chosen.id ? { ...entry, session: undefined } : entry));
  const temporary = `${tabsFile(directory)}.${crypto.randomUUID()}.tmp`;
  writeFileSync(temporary, JSON.stringify([...others, { ...tab, session: chosen.id, used: Date.now() }]), {
    mode: 0o600,
  });
  renameSync(temporary, tabsFile(directory));
  return chosen;
}

export async function giveToTab(directory: string, tab: Tab, id: string) {
  await changeTabs(directory, tab, async () => ({ id }));
}

export function takeForTab(place: Place, tab: Tab, wanted: "current" | "new") {
  return changeTabs(place.sessions, tab, async (): Promise<{ id: string; continues?: string }> => {
    const ids = sessionIds(place.sessions);
    const { mine, others } = tabSessions(place.sessions, tab);
    if (wanted === "current") {
      if (mine !== undefined && ids.includes(mine)) return { id: mine };
      const free = await freeSession(place, others);
      if (free) return { id: free.id, continues: free.name ?? free.title };
    }
    return { id: sessionIdAfter([...ids, ...others].sort().at(-1)) };
  });
}

async function freeSession(place: Place, others: Set<string>) {
  const sessions = await listSessions(place);
  const free = sessions.filter(
    ({ id, current }) =>
      !others.has(id) &&
      (current || !startedInBackground(place.sessions, id)) &&
      !isSessionRunning(join(place.sessions, id)),
  );
  return free.find((session) => session.current) ?? free[0];
}
