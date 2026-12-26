import { linkSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { hasCode } from "~/support/files.ts";

export function claimFile(path: string, content: string) {
  const temporary = `${path}.${crypto.randomUUID()}.tmp`;
  writeFileSync(temporary, content, { mode: 0o600 });
  try {
    linkSync(temporary, path);
  } catch (error) {
    if (!hasCode(error, "EEXIST")) throw error;
  } finally {
    unlinkSync(temporary);
  }
  return readFileSync(path, "utf8");
}
