import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { newestForegroundSession, startedInBackground } from "~/sessions/background-sessions.ts";
import { sessionIds } from "~/sessions/session-ids.ts";
import { claimFile } from "~/support/claim-file.ts";
import { hasCode, readIfPresent } from "~/support/files.ts";

export const NO_SESSION = "none";

const choiceFile = (directory: string) => join(directory, "current");

export async function currentSession(directory: string, ids: string[]) {
  return currentAmong(ids, await readIfPresent(choiceFile(directory)));
}

export function currentSessionNow(directory: string, ids: string[]) {
  return currentAmong(ids, chosenNow(directory));
}

export function forgetSessionIfCurrent(directory: string, id: string) {
  if (chosenNow(directory) !== id) return;
  const ids = sessionIds(directory);
  if (!ids.some((id) => startedInBackground(directory, id))) return rmSync(choiceFile(directory), { force: true });
  saveCurrentSession(directory, newestForegroundSession(directory, ids) ?? NO_SESSION);
}

function currentAmong(ids: string[], chosen: string | undefined) {
  if (chosen === NO_SESSION) return undefined;
  return chosen !== undefined && ids.includes(chosen) ? chosen : ids.at(-1);
}

function chosenNow(directory: string) {
  try {
    return readFileSync(choiceFile(directory), "utf8");
  } catch (error) {
    if (!hasCode(error, "ENOENT")) throw error;
    return undefined;
  }
}

export function saveCurrentSession(directory: string, id: string) {
  const temporary = `${choiceFile(directory)}.${crypto.randomUUID()}.tmp`;
  writeFileSync(temporary, id, { mode: 0o600 });
  renameSync(temporary, choiceFile(directory));
}

export async function pinCurrentSession(directory: string, ids: string[]) {
  const chosen = await readIfPresent(choiceFile(directory));
  const newest = newestForegroundSession(directory, ids) ?? NO_SESSION;
  if (chosen === undefined) claimFile(choiceFile(directory), newest);
  else if (chosen !== NO_SESSION && !ids.includes(chosen)) saveCurrentSession(directory, newest);
}
