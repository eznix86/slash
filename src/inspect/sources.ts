import { join } from "node:path";
import { calledScripts } from "~/inspect/called.ts";
import type { Install } from "~/inspect/install.ts";
import { LOCK_NAMES } from "~/inspect/lock-files.ts";
import { calledBy } from "~/inspect/own-scripts.ts";
import { members, projectOf } from "~/inspect/tree.ts";

export type Source = { path: string; sha256: string };

const CONFIGS = [".npmrc", ".pnpmfile.cjs", ".pnpmfile.mjs", "pnpm-workspace.yaml", "bunfig.toml"];

function manifestsOf(folder: string) {
  const root = projectOf(folder);
  const listed = ["", ...members(root)].map((member) => join(root, member, "package.json"));
  const settled = [root, folder].flatMap((one) => [...CONFIGS, ...LOCK_NAMES].map((name) => join(one, name)));
  return [...listed, ...settled];
}

function pathsOf(install: Install): string[] {
  if (install.kind === "npm") return install.isGlobal ? [] : manifestsOf(install.folder);
  if (install.kind !== "script" || install.from.kind === "address") return [];
  const { from } = install;
  if (from.kind === "project") return [from.path, ...calledBy(from.path).files.map((one) => one.path)];
  const { files, missing } = calledScripts(from.path, from.cwd);
  return [from.path, ...files, ...missing];
}

async function hashOf(path: string) {
  const file = Bun.file(path);
  if (!(await file.exists()) || (await file.stat()).isDirectory()) return "";
  return new Bun.CryptoHasher("sha256").update(await file.arrayBuffer()).digest("hex");
}

export const sourced = (paths: string[]): Promise<Source[]> =>
  Promise.all([...new Set(paths)].map(async (path) => ({ path, sha256: await hashOf(path) })));

export const sourcesOf = (installs: Install[]) => sourced(installs.flatMap(pathsOf));

export async function isUnchanged(sources: Source[]) {
  const now = await sourced(sources.map((one) => one.path));
  return Bun.deepEquals(now, sources);
}
