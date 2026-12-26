import { lstatSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { forgetSessionIfCurrent } from "~/sessions/current-session.ts";
import type { Place } from "~/sessions/place.ts";
import { isSessionId, sessionIds } from "~/sessions/session-ids.ts";
import { tryLockSession } from "~/sessions/session-lock.ts";
import { tryShare } from "~/support/lock.ts";
import { messageOf } from "~/support/message-of.ts";

export type Deletion =
  | { kind: "deleted" }
  | { kind: "busy" }
  | { kind: "unknown" }
  | { kind: "refused"; code: string }
  | { kind: "partial" };

const HIDDEN = ".deleted-";

export function deleteSession(place: Place, id: string): Deletion {
  if (!sessionIds(place.sessions).includes(id)) return { kind: "unknown" };
  let hidden: string | undefined;
  try {
    using folder = tryShare(place.lockFile);
    if (!folder) return { kind: "busy" };
    removeLeftovers(place.sessions);
    using lock = tryLockSession(place.sessions, id);
    if (!lock) return { kind: "busy" };
    if (!sessionIds(place.sessions).includes(id)) return { kind: "unknown" };
    const target = join(place.sessions, `${HIDDEN}${id}`);
    renameSync(join(place.sessions, id), target);
    hidden = target;
    forgetSessionIfCurrent(place.sessions, id);
    rmSync(hidden, { recursive: true });
    return { kind: "deleted" };
  } catch (error) {
    return hidden ? { kind: "partial" } : { kind: "refused", code: codeOf(error) };
  }
}

function removeLeftovers(directory: string) {
  for (const name of readdirSync(directory)) {
    const id = name.slice(HIDDEN.length);
    if (!name.startsWith(HIDDEN) || !isSessionId(id)) continue;
    const path = join(directory, name);
    if (!lstatSync(path).isDirectory()) continue;
    using lock = tryLockSession(directory, id);
    if (!lock) continue;
    try {
      rmSync(path, { recursive: true });
    } catch {
      continue;
    }
  }
}

function codeOf(error: unknown) {
  if (error instanceof Error && "code" in error) return String(error.code);
  return messageOf(error);
}
