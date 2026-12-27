import { readdir } from "node:fs/promises";
import { join } from "node:path";
import type { Ignores } from "~/agent/subagents/search-ignores.ts";

const SKIPPED_FOLDERS = new Set([".git", "node_modules"]);

export const NOTHING_IGNORED: Ignores = { inside: async () => NOTHING_IGNORED, has: () => false };

export async function* filesBelow(folder: string, above: Ignores, signal?: AbortSignal): AsyncGenerator<string> {
  signal?.throwIfAborted();
  const ignores = await above.inside(folder);
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    const path = join(folder, entry.name);
    if (ignores.has(path, entry.isDirectory())) continue;
    if (entry.isFile()) yield path;
    else if (entry.isDirectory() && !SKIPPED_FOLDERS.has(entry.name)) yield* filesBelow(path, ignores, signal);
  }
}
