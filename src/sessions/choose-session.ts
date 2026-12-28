import { existsSync } from "node:fs";
import { join } from "node:path";
import { COMMAND_NAME } from "~/config/name.ts";
import { currentSession, pinCurrentSession } from "~/sessions/current-session.ts";
import type { Place } from "~/sessions/place.ts";
import { sessionIdAfter, sessionIds } from "~/sessions/session-ids.ts";
import { tryLockSession } from "~/sessions/session-lock.ts";

export type SessionPick =
  | { kind: "current" }
  | { kind: "new" }
  | { kind: "aside" }
  | { kind: "named"; id: string }
  | { kind: "tab"; id: string; isNew: boolean };

export type SessionChoice =
  { kind: "held"; path: string; becomesCurrent: boolean; [Symbol.dispose](): void } | { kind: "busy"; path: string };

export async function chooseSession(place: Place, pick: SessionPick): Promise<SessionChoice> {
  switch (pick.kind) {
    case "current":
      for (;;) {
        const ids = sessionIds(place.sessions);
        const id = await currentSession(place.sessions, ids);
        if (id === undefined) return newSession(place, ids, true);
        const existing = existingSession(place, id, true);
        if (existing) return existing;
      }
    case "new":
      return newSession(place, sessionIds(place.sessions), true);
    case "aside": {
      const ids = sessionIds(place.sessions);
      await pinCurrentSession(place.sessions, ids);
      return newSession(place, ids, false);
    }
    case "tab": {
      const path = join(place.sessions, pick.id);
      const lock = tryLockSession(place.sessions, pick.id);
      return lock ? held(path, lock, true) : { kind: "busy", path };
    }
    case "named":
      for (;;) {
        if (!sessionIds(place.sessions).includes(pick.id)) throw unknownSession(place, pick.id);
        const existing = existingSession(place, pick.id, false);
        if (existing) return existing;
      }
  }
}

function existingSession(place: Place, id: string, becomesCurrent: boolean): SessionChoice | undefined {
  const path = join(place.sessions, id);
  const lock = tryLockSession(place.sessions, id);
  if (!lock) return { kind: "busy", path };
  if (existsSync(path)) return held(path, lock, becomesCurrent);
  lock[Symbol.dispose]();
  return undefined;
}

function newSession(place: Place, ids: string[], becomesCurrent: boolean): SessionChoice {
  for (let id = sessionIdAfter(ids.at(-1)); ; id = sessionIdAfter(id)) {
    const path = join(place.sessions, id);
    const lock = tryLockSession(place.sessions, id);
    if (!lock) continue;
    if (!existsSync(path)) return held(path, lock, becomesCurrent);
    lock[Symbol.dispose]();
  }
}

function held(path: string, lock: Disposable, becomesCurrent: boolean): SessionChoice {
  return { kind: "held", path, becomesCurrent, [Symbol.dispose]: () => lock[Symbol.dispose]() };
}

function unknownSession(place: Place, id: string) {
  const list = place.kind === "global" ? `${COMMAND_NAME} g sessions` : `${COMMAND_NAME} sessions`;
  return new Error(`Unknown session: ${id}. See ${list}.`);
}
