import { join } from "node:path";
import { readIfPresent, replaceFile } from "~/support/files.ts";
import { isRecord } from "~/support/guards.ts";
import { parsedJson } from "~/support/parsed-json.ts";
import { isVersion } from "~/updates/version.ts";

export type UpdateState = { checkedAt?: number; installed?: string; newest?: string };

const stateFile = (directory: string) => join(directory, "updates.json");

const isOptionalVersion = (value: unknown) => value === undefined || isVersion(value);

function isState(value: unknown): value is UpdateState {
  if (!isRecord(value)) return false;
  const { checkedAt, installed, newest } = value;
  const isTime = checkedAt === undefined || Number.isFinite(checkedAt);
  return isTime && isOptionalVersion(installed) && isOptionalVersion(newest);
}

export async function readState(directory: string): Promise<UpdateState> {
  const value = parsedJson((await readIfPresent(stateFile(directory))) ?? "{}");
  return isState(value) ? value : {};
}

export async function saveState(directory: string, change: UpdateState) {
  const state = { ...(await readState(directory)), ...change };
  await replaceFile(stateFile(directory), JSON.stringify(state), { mode: 0o600 });
}
