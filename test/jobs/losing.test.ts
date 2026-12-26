import { expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { rename } from "node:fs/promises";
import { join } from "node:path";
import { hostJob } from "~/commands/host/host-job.ts";
import { deliveryLines } from "~/commands/tasks/delivery-lines.ts";
import { finishMoves, noteSwap } from "~/undo/aside.ts";
import { undoStore } from "~/undo/history.ts";
import { applyUndo, listUndo } from "~/undo/restore.ts";
import { git, useRepository } from "~test/jobs/project.ts";

const { root, home, folder, sessions, write, read, repository, delivered } = useRepository();
const lines = (...all: string[]) => all.join("\n") + "\n";
const LETTERS = lines("a", "b", "c", "d", "e", "f", "g");

async function undo() {
  const store = undoStore(sessions());
  const { offers } = await listUndo(store, folder());
  await applyUndo(store, offers.undo!, { includesChanged: false });
}

test("a delivery that fails in the middle records what it wrote and says it is not complete", async () => {
  await repository({ "a.txt": "a\n", "locked/b.txt": "b\n" });
  const run = await delivered(
    (copy) => write({ "a.txt": "job\n", "locked/b.txt": "job\n" }, copy),
    async () => chmodSync(join(folder(), "locked"), 0o500),
  );
  chmodSync(join(folder(), "locked"), 0o700);
  expect([await read("a.txt"), await read("locked/b.txt")]).toEqual(["job\n", "b\n"]);
  expect(run.delivery.changed.map(({ path }) => path)).toEqual(["a.txt"]);
  expect(run.delivery.note).toStartWith("The delivery is not complete: ");
  expect(run.delivery.copy).toBe(run.inCopy);
  expect(deliveryLines(run.delivery).at(-1)).toContain("changes are in ");
  await undo();
  expect(await read("a.txt")).toBe("a\n");
});

test("a kill between moving a file aside and placing the new one is repaired", async () => {
  const moving = join(root(), "moving");
  const [target, temporary, taken] = ["a.txt", ".new", "kept"].map((name) => join(folder(), name));
  writeFileSync(target!, "mine\n");
  writeFileSync(temporary!, "theirs\n");
  noteSwap({ to: taken!, moving }, { target: target!, temporary: temporary! });
  renameSync(target!, taken!);
  finishMoves(moving);
  expect(await read("a.txt")).toBe("mine\n");
  expect(existsSync(temporary!)).toBe(false);
  expect(readdirSync(moving)).toEqual([]);
});

test("undo does not remove an edit made between two deliveries without asking", async () => {
  await repository({ "a.txt": LETTERS });
  const started = await delivered((copy) => write({ "a.txt": LETTERS.replace("a", "first") }, copy));
  const mine = LETTERS.replace("a", "first").replace("g", "mine");
  await write({ "a.txt": mine });
  await write({ "a.txt": LETTERS.replace("a", "first").replace("d", "second") }, started.inCopy);
  await started.deliver();
  const both = mine.replace("d", "second");
  expect(await read("a.txt")).toBe(both);
  await undo();
  expect(await read("a.txt")).toBe(both);
});

test("commits on another branch and in a stash are brought over", async () => {
  await repository({ "a.txt": "a\n" });
  const { delivery, holdsMore } = await delivered(async (copy) => {
    git(copy, "checkout", "--quiet", "-b", "side");
    await write({ "a.txt": "side\n" }, copy);
    git(copy, "commit", "--quiet", "-am", "on the side");
    git(copy, "checkout", "--quiet", "main");
    await write({ "a.txt": "stashed\n" }, copy);
    git(copy, "stash", "push", "--quiet", "-m", "kept aside");
  });
  expect(delivery.branches).toEqual(["slash/task-1", "slash/task-1-2"]);
  const subjects = delivery.branches!.map((branch) => git(folder(), "log", "-1", "--format=%s", branch));
  expect(subjects).toEqual(["on the side", "On main: kept aside"]);
  expect(await holdsMore()).toBe(false);
});

test("a branch named slash does not stop the commits", async () => {
  await repository({ "a.txt": "a\n" });
  git(folder(), "branch", "slash");
  const { delivery } = await delivered(async (copy) => {
    await write({ "a.txt": "committed\n" }, copy);
    git(copy, "commit", "--quiet", "-am", "from the job");
  });
  expect(delivery.branches).toEqual(["slash-task-1"]);
  expect(delivery.changed.map(({ path }) => path)).toEqual(["a.txt"]);
  expect(delivery.note).toBeUndefined();
});

test("new content in an untracked file of a repository inside the project keeps the copy", async () => {
  await repository({ "a.txt": "a\n" });
  mkdirSync(join(folder(), "inner"));
  git(join(folder(), "inner"), "init", "--quiet");
  await write({ "inner/new.txt": "one\n" });
  const { delivery, holdsMore } = await delivered((copy) => write({ "inner/new.txt": "two\n" }, copy));
  expect(delivery.left).toEqual(["inner/"]);
  expect(await holdsMore()).toBe(true);
});

test("ignored files that the job made are named, build and package folders are not", async () => {
  await repository({ ".gitignore": "node_modules\ndist\nsecrets\n.env.local\n" });
  const { delivery, holdsMore } = await delivered((copy) =>
    write({ ".env.local": "KEY=1\n", "secrets/deep/key": "k\n", "dist/a.js": "a\n", "node_modules/x.js": "x\n" }, copy),
  );
  expect(delivery.left).toEqual([".env.local", "secrets/deep/key"]);
  expect(delivery.copy).toBeDefined();
  expect(await holdsMore()).toBe(true);
});

test("a commit in a linked worktree inside the project does not reach the repository it came from", async () => {
  await repository({ "a.txt": "a\n" });
  const outside = join(root(), "outside");
  mkdirSync(outside);
  git(outside, "init", "--quiet");
  writeFileSync(join(outside, "o.txt"), "o\n");
  git(outside, "add", "--all");
  git(outside, "commit", "--quiet", "-m", "outside");
  git(outside, "worktree", "add", "--quiet", "-b", "linked", join(folder(), "linked"));
  const before = git(outside, "rev-parse", "linked");
  await delivered(async (copy) => {
    writeFileSync(join(copy, "linked", "o.txt"), "job\n");
    git(join(copy, "linked"), "add", "--all");
    git(join(copy, "linked"), "commit", "--quiet", "-m", "from the job");
  });
  expect(git(outside, "rev-parse", "linked")).toBe(before);
});

test("a rename that only changes case is delivered, and undone", async () => {
  await repository({ "Foo.ts": "foo\n", "Dir/Bar.ts": "bar\n" });
  const names = () => [...readdirSync(folder()), ...readdirSync(join(folder(), "dir"))].sort();
  const { delivery, holdsMore } = await delivered(async (copy) => {
    await rename(join(copy, "Foo.ts"), join(copy, "foo.ts"));
    await rename(join(copy, "Dir/Bar.ts"), join(copy, "Dir/bar.ts"));
  });
  expect(names()).toContain("foo.ts");
  expect(names()).toContain("bar.ts");
  expect(names()).not.toContain("Foo.ts");
  expect(delivery.conflicts).toEqual([]);
  expect(await holdsMore()).toBe(false);
  await undo();
  expect(names()).toContain("Foo.ts");
  expect(names()).toContain("Bar.ts");
  expect(await read("Foo.ts")).toBe("foo\n");
});

test("deliveries leave no lock files in the folder of the copies", async () => {
  await repository({ "a.txt": "a\n" });
  await delivered((copy) => write({ "a.txt": "job\n" }, copy));
  expect(readdirSync(join(home(), "_copies")).filter((name) => name.endsWith(".lock"))).toEqual([]);
});

test("a task whose run cannot begin again after a failed copy is reported as broken", async () => {
  const broken: string[] = [];
  const run = { id: "job-x", folder: folder(), session: "s", title: "t", startedAt: 0 };
  const gone = join(root(), "gone");
  const hosted = hostJob({
    home: home(),
    plan: { kind: "copy", name: "aaaaaaaa", original: gone, copy: join(root(), "c"), work: gone, inOriginal: gone },
    undo: undoStore(sessions()),
    run,
    branch: "slash/task-1",
    runs: () => {
      throw new Error("no run");
    },
    save: () => {},
    tell: () => {},
    onSettled: () => {},
    onBroken: (reason) => broken.push(reason),
  });
  rmSync(gone, { recursive: true, force: true });
  await hosted.start(async () => {
    throw new Error("no model");
  });
  expect(broken).toEqual(["no model"]);
});
