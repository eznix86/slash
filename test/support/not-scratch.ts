import { mkdirSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

export function notScratchOfAMachine() {
  if (process.platform !== "linux") return tmpdir();
  const folder = join(homedir(), ".cache", "slash-test");
  mkdirSync(folder, { recursive: true });
  return folder;
}
