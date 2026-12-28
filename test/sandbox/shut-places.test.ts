import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { rulesFor } from "~/sandbox/rules.ts";
import { realest } from "~/sandbox/rule-files.ts";

let root = "";
beforeEach(async () => (root = await realpath(await mkdtemp(join(tmpdir(), "slash-shut-")))));
afterEach(() => rm(root, { recursive: true, force: true }));

const entry = (value: string) => ({ value, written: value, file: "sandbox.json" });

test("on Linux, what runs later in an added folder is shut before it exists", async () => {
  const added = join(root, "added");
  await mkdir(join(added, ".git"), { recursive: true });
  await Bun.write(join(added, ".git/modules/lib/HEAD"), "ref: refs/heads/main\n");
  const rules = rulesFor({
    project: join(root, "project"),
    slashHome: join(root, "slash"),
    home: join(root, "home"),
    platform: "linux",
    own: { write: [entry(added)], hide: [] },
  });
  const later = [
    ".git/hooks",
    ".git/config",
    ".git/config.worktree",
    ".vscode",
    ".idea",
    ".claude/commands",
    ".claude/settings.json",
    ".git/modules/lib/hooks",
    ".git/modules/lib/config",
  ];
  for (const name of later) expect(rules.filesystem.denyWrite).toContain(join(added, name));
});

test("on Linux, a hidden place that was left out of a copy stays closed for writing there", async () => {
  const [original, copy] = [join(root, "app"), join(root, "slash/_copies/mine/app")];
  await mkdir(copy, { recursive: true });
  const rules = rulesFor({
    project: copy,
    slashHome: join(root, "slash"),
    home: join(root, "home"),
    platform: "linux",
    own: { write: [], hide: [entry(join(original, "private"))] },
    copy: { original, copy },
  });
  expect(rules.filesystem.denyWrite).toContain(join(copy, "private"));
});

test("a dangling link leads to where it points", async () => {
  await mkdir(join(root, "slash"));
  await symlink(join(root, "kept/rules.json"), join(root, "slash/sandbox.json"));
  await symlink("kept", join(root, "linked"));
  expect(realest(join(root, "slash/sandbox.json"))).toBe(join(root, "kept/rules.json"));
  expect(realest(join(root, "linked/under"))).toBe(join(root, "kept/under"));
});
