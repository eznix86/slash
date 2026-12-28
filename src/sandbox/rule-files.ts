import { existsSync, readdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { follow } from "~/support/follow.ts";

export const RULES_FILE = "sandbox.json";

export const realest = (path: string) => (existsSync(path) ? realpathSync.native(path) : follow(path));

export const spellings = (paths: readonly string[]) => [...new Set(paths.flatMap((path) => [path, realest(path)]))];

export const escaped = (path: string) => path.replace(/[[*?]/g, "[$&]");

export function foldersIn(slashHome: string) {
  try {
    return readdirSync(slashHome);
  } catch {
    return [];
  }
}

export const ruleFiles = (slashHome: string) => [
  join(slashHome, RULES_FILE),
  ...foldersIn(slashHome).map((name) => join(slashHome, name, RULES_FILE)),
];

export function ruleSpellings(slashHome: string) {
  const written = spellings([slashHome]).flatMap(ruleFiles);
  const linked = written.filter((path) => existsSync(path)).map(realest);
  return [...new Set([...written, ...linked])];
}
