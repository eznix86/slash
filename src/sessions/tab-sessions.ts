import { readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isLeftToTheBackground, markUsedInTab } from "~/sessions/background-sessions.ts";
import { currentSession, currentSessionNow } from "~/sessions/current-session.ts";
import { readableSummary } from "~/sessions/list-sessions.ts";
import type { Place } from "~/sessions/place.ts";
import { sessionIdAfter, sessionIds } from "~/sessions/session-ids.ts";
import { sessionName } from "~/sessions/session-name.ts";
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

function sharedBetween(living: readonly Entry[], tab: Tab | undefined) {
  const isMine = (entry: Entry) => tab !== undefined && isSameTab(entry, tab);
  return {
    mine: living.find(isMine)?.session,
    others: new Set(living.filter((entry) => !isMine(entry)).flatMap((entry) => entry.session ?? [])),
    kept: living.filter((entry) => !isMine(entry)),
  };
}

export const tabSessions = (directory: string, tab: Tab | undefined) =>
  sharedBetween(livingTabs(savedTabs(directory)), tab);

export function sessionOfTab(directory: string, tab: Tab | undefined) {
  const ids = sessionIds(directory);
  const { mine } = tabSessions(directory, tab);
  return mine !== undefined && ids.includes(mine) ? mine : currentSessionNow(directory, ids);
}

type Shared = ReturnType<typeof sharedBetween>;

type Choose<T> = (shared: Shared) => T | undefined;

async function changeTabs<T extends { id: string }>(directory: string, tab: Tab, choose: Choose<T>) {
  using _lock = await waitForLockRemovedOnRelease(join(directory, "tabs.lock"));
  const shared = tabSessions(directory, tab);
  const chosen = choose(shared);
  if (chosen === undefined) return chosen;
  const others = shared.kept.map((entry) => (entry.session === chosen.id ? { ...entry, session: undefined } : entry));
  const temporary = `${tabsFile(directory)}.${crypto.randomUUID()}.tmp`;
  writeFileSync(temporary, JSON.stringify([...others, { ...tab, session: chosen.id, used: Date.now() }]), {
    mode: 0o600,
  });
  renameSync(temporary, tabsFile(directory));
  markUsedInTab(join(directory, chosen.id));
  return chosen;
}

export async function giveToTab(directory: string, tab: Tab, id: string) {
  await changeTabs(directory, tab, () => ({ id }));
}

type Taken = { id: string; continues?: string; isNew?: boolean };

const isFree = (directory: string, id: string, others: Set<string>) =>
  !others.has(id) && !isSessionRunning(join(directory, id));

export async function takeForTab({ sessions }: Place, tab: Tab, wanted: "current" | "new"): Promise<Taken> {
  for (;;) {
    const { mine, others } = tabSessions(sessions, tab);
    const seeks = wanted === "current" && (mine === undefined || !sessionIds(sessions).includes(mine));
    const free = seeks ? await freeSession(sessions, others) : undefined;
    const taken = await changeTabs<Taken>(sessions, tab, (shared) => {
      const ids = sessionIds(sessions);
      if (wanted === "current" && shared.mine !== undefined && ids.includes(shared.mine)) return { id: shared.mine };
      if (free) return isFree(sessions, free.id, shared.others) ? free : undefined;
      return {
        id: sessionIdAfter([...ids, ...shared.others].sort().at(-1)),
        isNew: wanted === "new" || ids.length > 0,
      };
    });
    if (taken) return taken;
  }
}

function saidIn(directory: string, id: string) {
  const path = join(directory, id);
  const summary = readableSummary(path);
  return summary && { id, continues: sessionName(path) ?? summary.title, lastActivity: summary.lastActivity };
}

const writtenAt = (directory: string, id: string) =>
  statSync(join(directory, id, "main.jsonl"), { throwIfNoEntry: false })?.mtimeMs ?? 0;

async function freeSession(directory: string, others: Set<string>) {
  const ids = sessionIds(directory);
  const current = await currentSession(directory, ids);
  const atCurrent = current !== undefined && isFree(directory, current, others) && saidIn(directory, current);
  if (atCurrent) return { id: atCurrent.id, continues: atCurrent.continues };
  const candidates = ids
    .map((id) => ({ id, written: writtenAt(directory, id) }))
    .sort((one, other) => other.written - one.written || other.id.localeCompare(one.id));
  let newest: ReturnType<typeof saidIn>;
  for (const { id, written } of candidates) {
    if (newest && written < newest.lastActivity) break;
    if (!isFree(directory, id, others) || isLeftToTheBackground(directory, id)) continue;
    const said = saidIn(directory, id);
    if (said && (!newest || said.lastActivity > newest.lastActivity)) newest = said;
  }
  return newest && { id: newest.id, continues: newest.continues };
}
