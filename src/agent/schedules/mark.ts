import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const MARK = "schedules";

export function markScheduled(session: string) {
  writeFileSync(join(session, MARK), "", { mode: 0o600 });
}

export const unmarkScheduled = (session: string) => rmSync(join(session, MARK), { force: true });

export const hasSchedules = (session: string) => existsSync(join(session, MARK));
