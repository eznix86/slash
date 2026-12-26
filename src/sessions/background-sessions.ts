import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const MARKER = "background";
const AGENT_MARKER = "started-by-agent";

export function markStartedInBackground(session: string) {
  writeFileSync(join(session, MARKER), "", { mode: 0o600 });
}

export function startedInBackground(directory: string, id: string) {
  return existsSync(join(directory, id, MARKER));
}

export function newestForegroundSession(directory: string, ids: string[]) {
  return ids.findLast((id) => !startedInBackground(directory, id));
}

export function markStartedByAgent(session: string) {
  writeFileSync(join(session, AGENT_MARKER), "", { mode: 0o600 });
}

export const startedByAgent = (session: string) => existsSync(join(session, AGENT_MARKER));
