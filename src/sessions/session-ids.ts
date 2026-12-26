import { readdirSync } from "node:fs";

const SESSION_ID = /^(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z$/;

export const isSessionId = (name: string) => SESSION_ID.test(name);

export function sessionIds(directory: string) {
  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && isSessionId(entry.name))
    .map((entry) => entry.name)
    .sort();
}

export function sessionIdAfter(newest: string | undefined) {
  const earliest = newest ? Date.parse(newest.replace(SESSION_ID, "$1T$2:$3:$4.$5Z")) + 1 : 0;
  return new Date(Math.max(Date.now(), earliest)).toISOString().replace(/[:.]/g, "-");
}
