import { readFileSync } from "node:fs";
import { join } from "node:path";
import { clean } from "~/console/rendering/clean.ts";
import { replaceFile } from "~/support/files.ts";

const FILE = "name";
const LONGEST = 200;

function cleanName(text: string) {
  const line = clean(text).replace(/\s+/g, " ").trim();
  return Array.from(line).slice(0, LONGEST).join("").trimEnd() || undefined;
}

export function sessionName(session: string) {
  try {
    return cleanName(readFileSync(join(session, FILE), "utf8"));
  } catch {
    return undefined;
  }
}

export function sessionNameFile(session: string) {
  return {
    load: () => sessionName(session),
    async save(text: string) {
      const name = cleanName(text);
      if (name) await replaceFile(join(session, FILE), name, { mode: 0o600 });
      return name;
    },
  };
}
