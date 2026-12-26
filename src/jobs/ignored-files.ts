import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { userGit } from "~/jobs/user-git.ts";
import { isRegeneratedName } from "~/support/regenerated.ts";
import { type Repository, userExcludes } from "~/undo/repository.ts";

export type Signatures = Record<string, string>;

const MORE_REGENERATED = new Set([".git", "vendor", "Pods", "DerivedData", ".gradle", ".output", "obj"]);
const FILES_BETWEEN_PAUSES = 500;

const isLeftOut = (name: string) =>
  isRegeneratedName(name) || MORE_REGENERATED.has(name) || name.endsWith(".pyc") || name.endsWith(".log");

export async function signaturesUnder(root: string, paths: readonly string[]) {
  const signatures: Signatures = {};
  const waiting = [...paths];
  let seen = 0;
  while (waiting.length > 0) {
    const path = waiting.pop()!.replace(/\/$/, "");
    if (path.split("/").some(isLeftOut)) continue;
    if (++seen % FILES_BETWEEN_PAUSES === 0) await Bun.sleep(0);
    const stats = lstatSync(join(root, path), { throwIfNoEntry: false });
    if (!stats) continue;
    if (!stats.isDirectory()) {
      signatures[path] = `${stats.size}:${stats.mtimeMs}`;
      continue;
    }
    const names = readdirSync(join(root, path));
    if (names.includes(".git")) {
      const head = await userGit(join(root, path), ["rev-parse", "HEAD"]);
      signatures[`${path}/`] = head.output;
    }
    for (const name of names) waiting.push(`${path}/${name}`);
  }
  return signatures;
}

export async function ignoredFiles(repository: Repository, copy: string) {
  const at = { workTree: copy, excludes: await userExcludes(copy) };
  const listed = await repository.text(
    ["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory"],
    at,
  );
  return signaturesUnder(copy, listed.split("\0").filter(Boolean));
}
