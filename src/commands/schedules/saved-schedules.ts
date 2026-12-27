import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { dueAt } from "~/agent/schedules/due.ts";
import { hasSchedules, unmarkScheduled } from "~/agent/schedules/mark.ts";
import { readSaved, removeSaved } from "~/agent/schedules/saved.ts";
import type { Schedule } from "~/agent/schedules/store.ts";
import { describeWhen } from "~/agent/schedules/when.ts";
import type { App } from "~/app.ts";
import { underHome } from "~/config/home.ts";
import { COMMAND_NAME } from "~/config/name.ts";
import { hostAddress } from "~/sessions/host-address.ts";
import { type PlaceKind, placeKindOf } from "~/sessions/place.ts";
import { sessionIds } from "~/sessions/session-ids.ts";
import { tryLockSession } from "~/sessions/session-lock.ts";
import { isHeld, tryShare } from "~/support/lock.ts";
import { mapAtMost } from "~/support/map-at-most.ts";
import { messageOf } from "~/support/message-of.ts";
import { askHost } from "~/tasks/protocol.ts";
import { openTaskStore } from "~/tasks/store.ts";

export type SavedSchedule = {
  id: string;
  title: string;
  prompt: string;
  when: string;
  next: { kind: "at"; at: number } | { kind: "paused" } | { kind: "failedOut" };
  place: PlaceKind;
  folder?: string;
  session: string;
};

const MOST_READS = 8;

const lockOf = (session: string) => `${session}.lock`;

function folderOf(directory: string) {
  const file = join(directory, "folder");
  return existsSync(file) ? readFileSync(file, "utf8") : undefined;
}

function scheduledSessions(app: App) {
  return readdirSync(app.home.directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => {
      const directory = join(app.home.directory, entry.name);
      return sessionIds(directory).map((id) => join(directory, id));
    })
    .filter(hasSchedules);
}

function tryHold(session: string) {
  const directory = dirname(session);
  const folder = tryShare(join(directory, "run.lock"));
  const lock = folder && tryLockSession(directory, session.slice(directory.length + 1));
  if (!lock) {
    folder?.[Symbol.dispose]();
    return undefined;
  }
  return {
    [Symbol.dispose]() {
      lock[Symbol.dispose]();
      folder[Symbol.dispose]();
    },
  };
}

async function unmarkIfEmpty(session: string) {
  using held = tryHold(session);
  if (held && !(await readSaved(session, context))?.schedules.length) unmarkScheduled(session);
}

function nextOf(schedule: Schedule, isTicking: boolean): SavedSchedule["next"] {
  const at = dueAt(schedule);
  if (at === undefined) return { kind: "failedOut" };
  return isTicking ? { kind: "at", at } : { kind: "paused" };
}

async function savedIn(app: App, session: string): Promise<SavedSchedule[]> {
  const doc = await readSaved(session, context).catch((error: unknown) => {
    app.terminal.warn(messageOf(error));
  });
  if (!doc) return [];
  if (doc.schedules.length === 0) await unmarkIfEmpty(session);
  const isTicking = doc.isTicking && isHeld(lockOf(session));
  const place = placeKindOf(session, app.home);
  const folder = folderOf(dirname(session));
  return doc.schedules.map((schedule) => {
    const { id, title, prompt } = schedule;
    const when = describeWhen(schedule.when, app.clock.now());
    return { id, title, prompt, when, next: nextOf(schedule, isTicking), place, folder, session };
  });
}

const order = ({ next }: SavedSchedule) => (next.kind === "at" ? next.at : Number.MAX_SAFE_INTEGER);

function inListOrder(saved: SavedSchedule[], first: string | undefined) {
  const rank = (schedule: SavedSchedule) => (schedule.session === first ? 0 : 1);
  return saved.sort((one, other) => rank(one) - rank(other) || order(one) - order(other));
}

export async function savedSchedules(app: App, first?: string) {
  const saved = await mapAtMost(MOST_READS, scheduledSessions(app), (session) => savedIn(app, session));
  return inListOrder(saved.flat(), first);
}

export async function readAgain(app: App, saved: SavedSchedule[], session: string, first?: string) {
  const others = saved.filter((schedule) => schedule.session !== session);
  return inListOrder([...others, ...(await savedIn(app, session))], first);
}

export const folderShown = ({ place, folder }: SavedSchedule) =>
  place === "global" || folder === undefined ? "global" : underHome(folder);

export async function removeSchedule(app: App, { id, title, session }: SavedSchedule) {
  {
    using held = tryHold(session);
    if (held) return await removeSaved(session, id, context);
  }
  const socket = hostAddress(session);
  const busy = `"${title}" is open in another run. Remove it there with ${COMMAND_NAME} cron.`;
  if (socket === undefined) throw new Error(busy);
  try {
    await askHost(openTaskStore(app.home).socketPath(socket), { kind: "removeSchedule", id }, 5000);
  } catch {
    throw new Error(busy);
  }
}
