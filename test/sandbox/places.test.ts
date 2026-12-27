import { expect, test } from "bun:test";
import { mkdir, mkdtempDisposable, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitSettings } from "~/sandbox/places.ts";

test("a repository made after an earlier look is found, even with the old time put back", async () => {
  await using place = await mkdtempDisposable(join(tmpdir(), "slash-places-"));
  const nested = join(place.path, "a", "b");
  await mkdir(nested, { recursive: true });
  const old = new Date(2000, 0, 1);
  await utimes(nested, old, old);
  await Bun.sleep(150);
  expect(gitSettings(place.path)).toEqual([]);
  await mkdir(join(nested, ".git"));
  await utimes(nested, old, old);
  expect(gitSettings(place.path)).toContain(join(nested, ".git", "config"));
  await writeFile(join(place.path, ".git"), "gitdir: elsewhere\n");
  expect(gitSettings(place.path)).toContain(join(place.path, ".git"));
});
