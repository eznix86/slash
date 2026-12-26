import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hasCode } from "~/support/files.ts";

const FILE = "host";

export function saveHostAddress(session: string, socket: string) {
  writeFileSync(join(session, FILE), socket, { mode: 0o600 });
}

export function hostAddress(session: string) {
  try {
    return readFileSync(join(session, FILE), "utf8");
  } catch (error) {
    if (!hasCode(error, "ENOENT")) throw error;
    return undefined;
  }
}
