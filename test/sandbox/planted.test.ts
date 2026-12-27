import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { appendFile, mkdtempDisposable, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { userGit } from "~/jobs/user-git.ts";

test("git that slash runs in a folder starts no program that the folder settings name", async () => {
  await using place = await mkdtempDisposable(join(tmpdir(), "slash-planted-"));
  const folder = join(place.path, "app");
  const ran = join(place.path, "ran");
  const git = (...args: string[]) =>
    Bun.spawnSync(["git", "-c", "user.email=a@b", "-c", "user.name=a", ...args], { cwd: folder });
  Bun.spawnSync(["git", "init", "--quiet", "--template=", folder]);
  await writeFile(join(folder, "a"), "1\n");
  await writeFile(join(folder, "b"), "1\n");
  git("add", "a", "b");
  git("commit", "--quiet", "-m", "first");
  const program = (name: string) => `touch ${ran}-${name}; cat`;
  await appendFile(
    join(folder, ".git", "config"),
    [
      `[diff]\n\texternal = "${program("external")}"`,
      `[diff "d"]\n\ttextconv = "${program("textconv")}"`,
      `[filter "f.g"]\n\tclean = "${program("filter")}"\n\trequired = true`,
      `[core]\n\tfsmonitor = "${program("monitor")}"`,
    ].join("\n"),
  );
  await writeFile(join(folder, ".gitattributes"), "a filter=f.g\nb diff=d\n");
  await writeFile(join(folder, "a"), "2\n");
  await writeFile(join(folder, "b"), "2\n");

  for (const args of [
    ["status", "--porcelain"],
    ["diff", "HEAD"],
    ["ls-files", "--modified"],
    ["stash", "list"],
  ]) {
    expect((await userGit(folder, args)).code).toBe(0);
  }

  const names = ["external", "textconv", "filter", "monitor"];
  expect(names.filter((name) => existsSync(`${ran}-${name}`))).toEqual([]);
});
