import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { createLineMatcher } from "~/agent/subagents/line-matcher.ts";
import { ignoresAbove } from "~/agent/subagents/search-ignores.ts";

let folder: string;
beforeEach(async () => (folder = await mkdtemp(join(tmpdir(), "pi-search-"))));
afterEach(() => rm(folder, { recursive: true, force: true }));

async function write(path: string, text = "") {
  await mkdir(dirname(join(folder, path)), { recursive: true });
  await writeFile(join(folder, path), text);
}

async function kept(start: string, paths: string[]) {
  const ignores = await (await ignoresAbove(join(folder, start))).inside(join(folder, start));
  const found: string[] = [];
  for (const path of paths) {
    const parts = path.split("/");
    let at = join(folder, start);
    let isIgnored = false;
    let below = ignores;
    for (const [index, part] of parts.entries()) {
      at = join(at, part);
      const isFolder = index < parts.length - 1;
      if ((isIgnored = below.has(at, isFolder))) break;
      if (isFolder) below = await below.inside(at);
    }
    if (!isIgnored) found.push(relative(join(folder, start), at));
  }
  return found;
}

test("the .gitignore rules of the repository are obeyed from its root down", async () => {
  await write(".git/HEAD");
  await write(".gitignore", "# built\ndist/\n*.log\n!keep.log\n/root-only.txt\ndocs/*.tmp\n");
  await write("src/.gitignore", "secret.*\n");

  const paths = ["a.ts", "a.log", "keep.log", "dist/a.js", "root-only.txt", "src/root-only.txt", "docs/a.tmp"];
  expect(await kept("", [...paths, "src/secret.ts", "other/secret.ts"])).toEqual([
    "a.ts",
    "keep.log",
    "src/root-only.txt",
    "other/secret.ts",
  ]);
  expect(await kept("src", ["b.log", "secret.ts", "b.ts"])).toEqual(["b.ts"]);
});

test("without a repository only the folder's own rules count", async () => {
  await write(".gitignore", "*.log\n");
  await write("src/a.log");

  expect(await kept("src", ["a.log"])).toEqual(["a.log"]);
});

test("a search that backtracks for too long ends with a clear error and frees the process", async () => {
  using matcher = createLineMatcher("^(\\w+\\s?)*$", { milliseconds: 500 });
  const text = `${"a".repeat(40)}!\n`.repeat(20_000);
  const since = performance.now();
  let ticks = 0;
  const ticking = setInterval(() => ticks++, 50);

  await expect(matcher.matching(text, { most: 1, searched: 2000 })).rejects.toThrow("Use a simpler pattern");

  clearInterval(ticking);
  expect(performance.now() - since).toBeLessThan(2000);
  expect(ticks).toBeGreaterThan(3);
});

test("a stopped call ends the search at once", async () => {
  const stop = new AbortController();
  using matcher = createLineMatcher("^(\\w+\\s?)*$", { milliseconds: 30_000, signal: stop.signal });
  const searching = matcher.matching(`${"a".repeat(40)}!\n`.repeat(20_000), { most: 1, searched: 2000 });
  setTimeout(() => stop.abort(new Error("stopped")), 100);

  await expect(searching).rejects.toThrow("stopped");
});

test("a worktree, where .git is a file, obeys the .gitignore of its root", async () => {
  await write(".git", "gitdir: elsewhere\n");
  await write(".gitignore", "*.log\n");

  expect(await kept("src", ["b.log", "b.ts"])).toEqual(["b.ts"]);
});
