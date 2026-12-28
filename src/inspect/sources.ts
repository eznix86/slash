import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Install } from "~/inspect/install.ts";
import { LOCK_NAMES } from "~/inspect/lock-files.ts";
import { calledBy } from "~/inspect/own-scripts.ts";
import { members, projectOf } from "~/inspect/tree.ts";

export type Source = { path: string; sha256: string };

function manifestsOf(folder: string) {
  const root = projectOf(folder);
  const listed = ["", ...members(root)].map((member) => join(root, member, "package.json"));
  return [...listed, ...LOCK_NAMES.map((name) => join(root, name)).filter((path) => existsSync(path))];
}

function pathsOf(install: Install): string[] {
  if (install.kind === "npm") return install.action === "run" || install.isGlobal ? [] : manifestsOf(install.folder);
  if (install.kind !== "script" || install.from.kind === "address") return [];
  if (install.from.kind === "file") return [install.from.path];
  return [install.from.path, ...calledBy(install.from.path).files.map((one) => one.path)];
}

async function hashOf(path: string) {
  const file = Bun.file(path);
  if (!(await file.exists())) return "";
  return new Bun.CryptoHasher("sha256").update(await file.arrayBuffer()).digest("hex");
}

export const sourced = (paths: string[]): Promise<Source[]> =>
  Promise.all([...new Set(paths)].map(async (path) => ({ path, sha256: await hashOf(path) })));

export const sourcesOf = (installs: Install[]) => sourced(installs.flatMap(pathsOf));

export async function isUnchanged(sources: Source[]) {
  const now = await sourced(sources.map((one) => one.path));
  return Bun.deepEquals(now, sources);
}
