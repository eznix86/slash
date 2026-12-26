import { expect, test } from "bun:test";
import { chmodSync, existsSync, lstatSync, readlinkSync, symlinkSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { planJob, projectFolderOf } from "~/jobs/plan.ts";
import { applyUndo, listUndo } from "~/undo/restore.ts";
import { undoStore } from "~/undo/history.ts";
import { git, useRepository } from "~test/jobs/project.ts";

const { root, home, folder, sessions, write, read, repository, job, delivered } = useRepository();
const lines = (...all: string[]) => all.join("\n") + "\n";
const LETTERS = lines("a", "b", "c", "d", "e", "f", "g");

test("the copy holds uncommitted, untracked and ignored files at once", async () => {
  await repository({ ".gitignore": "node_modules\n.env\n", "a.txt": "one\n" });
  await write({ "a.txt": "changed\n", "new.txt": "new\n", ".env": "KEY=1\n", "node_modules/x/index.js": "x\n" });
  const { inCopy } = await job();
  expect(await read("a.txt", inCopy)).toBe("changed\n");
  expect(await read("new.txt", inCopy)).toBe("new\n");
  expect(await read(".env", inCopy)).toBe("KEY=1\n");
  expect(await read("node_modules/x/index.js", inCopy)).toBe("x\n");
  expect(lstatSync(join(inCopy, "..")).mode & 0o777).toBe(0o700);
});

test("ignored files that the job changed are never delivered", async () => {
  await repository({ ".gitignore": "node_modules\n.env\ndist\n" });
  await write({ ".env": "KEY=1\n" });
  const { delivery } = await delivered((copy) =>
    write({ ".env": "KEY=2\n", "dist/out.js": "built\n", "node_modules/y.js": "y\n", ".git/marker": "m" }, copy),
  );
  expect(await read(".env")).toBe("KEY=1\n");
  expect(["dist", "node_modules", ".git/marker"].filter((path) => existsSync(join(folder(), path)))).toEqual([]);
  expect(delivery.changed).toEqual([]);
});

test("a change, a new folder, a delete and odd names are delivered with their lines", async () => {
  await repository({ "a.txt": "one\n", "old/gone.txt": "bye\n" });
  const { delivery, holdsMore } = await delivered(async (copy) => {
    await write({ "a.txt": "two\n", "new dir/with space.txt": "s\n", "new dir/two\nlines": "n\n" }, copy);
    await rm(join(copy, "old/gone.txt"));
  });
  expect(await read("a.txt")).toBe("two\n");
  expect(await read("new dir/with space.txt")).toBe("s\n");
  expect(await read("new dir/two\nlines")).toBe("n\n");
  expect(existsSync(join(folder(), "old"))).toBe(false);
  expect(delivery.changed).toContainEqual({ path: "a.txt", added: 1, removed: 1 });
  expect(delivery.changed).toHaveLength(4);
  expect(delivery.copy).toBeUndefined();
  expect(await holdsMore()).toBe(false);
});

test("a file that became a folder and a folder that became a file are delivered", async () => {
  await repository({ one: "file\n", "two/inner": "x\n" });
  await delivered(async (copy) => {
    await rm(join(copy, "one"));
    await rm(join(copy, "two"), { recursive: true });
    await write({ "one/inner": "now a folder\n", two: "now a file\n" }, copy);
  });
  expect(await read("one/inner")).toBe("now a folder\n");
  expect(await read("two")).toBe("now a file\n");
});

test("a mode change and links are delivered", async () => {
  await repository({ "run.sh": "echo\n", "a.txt": "a\n" });
  await delivered(async (copy) => {
    chmodSync(join(copy, "run.sh"), 0o755);
    symlinkSync("a.txt", join(copy, "link"));
  });
  expect(lstatSync(join(folder(), "run.sh")).mode & 0o111).not.toBe(0);
  expect(readlinkSync(join(folder(), "link"))).toBe("a.txt");
});

test("nothing is written through a link that leads out of the project", async () => {
  await repository({ "data/a.txt": "a\n" });
  const outside = join(root(), "outside");
  await mkdir(outside);
  await writeFile(join(outside, "a.txt"), "a\n");
  const { delivery } = await delivered(
    (copy) => write({ "data/a.txt": "job\n" }, copy),
    async () => {
      await rm(join(folder(), "data"), { recursive: true });
      symlinkSync(outside, join(folder(), "data"));
    },
  );
  expect(await read("a.txt", outside)).toBe("a\n");
  expect(delivery.conflicts).toEqual(["data/a.txt"]);
});

test("a file changed on both sides in different lines is merged", async () => {
  await repository({ "a.txt": LETTERS });
  const { delivery } = await delivered(
    (copy) => write({ "a.txt": LETTERS.replace("a", "job") }, copy),
    () => write({ "a.txt": LETTERS.replace("g", "mine") }),
  );
  expect(await read("a.txt")).toBe(LETTERS.replace("a", "job").replace("g", "mine"));
  expect(delivery.conflicts).toEqual([]);
});

test("a file that both changed to the same is left as it is", async () => {
  await repository({ "a.txt": "a\n" });
  const { delivery } = await delivered(
    (copy) => write({ "a.txt": "same\n" }, copy),
    () => write({ "a.txt": "same\n" }),
  );
  expect(delivery).toMatchObject({ changed: [], conflicts: [] });
});

test("a conflict keeps the user's file, puts the markers in the copy and asks once", async () => {
  await repository({ "a.txt": "a\n", "b.txt": "b\n" });
  const { delivery, unsolved, inCopy } = await delivered(
    (copy) => write({ "a.txt": "job\n", "b.txt": "also\n" }, copy),
    () => write({ "a.txt": "mine\n" }),
  );
  expect(await read("a.txt")).toBe("mine\n");
  expect(await read("b.txt")).toBe("also\n");
  expect(await read("a.txt", inCopy)).toContain("<<<<<<< your version\nmine\n");
  expect(unsolved).toEqual(["a.txt"]);
  expect(delivery).toMatchObject({ conflicts: ["a.txt"], copy: inCopy });
});

test("a solved conflict is delivered over the user's version", async () => {
  await repository({ "a.txt": "a\n" });
  const started = await delivered(
    (copy) => write({ "a.txt": "job\n" }, copy),
    () => write({ "a.txt": "mine\n" }),
  );
  await write({ "a.txt": "mine and job\n" }, started.inCopy);
  const again = await started.deliver(false);
  expect(await read("a.txt")).toBe("mine and job\n");
  expect(again.delivery.conflicts).toEqual([]);
  expect(await started.holdsMore()).toBe(false);
});

test("a conflict that is still marked leaves the user's file and names the copy", async () => {
  await repository({ "a.txt": "a\n" });
  const started = await delivered(
    (copy) => write({ "a.txt": "job\n" }, copy),
    () => write({ "a.txt": "mine\n" }),
  );
  const again = await started.deliver(false);
  expect(await read("a.txt")).toBe("mine\n");
  expect(again).toMatchObject({ unsolved: [], delivery: { conflicts: ["a.txt"], copy: started.inCopy } });
  expect(await started.holdsMore()).toBe(true);
});

test.each([
  ["a file that is not text", new Uint8Array([0, 1]), new Uint8Array([0, 2])],
  ["a delete against a change", undefined, new TextEncoder().encode("mine\n")],
])("%s that both changed keeps the user's version without asking", async (_name, theirs, mine) => {
  await repository({ "a.bin": "a\n" });
  const { delivery, unsolved } = await delivered(
    async (copy) => (theirs ? write({ "a.bin": theirs }, copy) : rm(join(copy, "a.bin"))),
    () => write({ "a.bin": mine }),
  );
  expect(new Uint8Array(await Bun.file(join(folder(), "a.bin")).bytes())).toEqual(mine);
  expect(delivery.conflicts).toEqual(["a.bin"]);
  expect(unsolved).toEqual([]);
});

test("a later delivery sends only what changed since the last one", async () => {
  await repository({ "a.txt": "a\n", "b.txt": "b\n" });
  const started = await delivered((copy) => write({ "a.txt": "first\n" }, copy));
  await write({ "a.txt": "mine\n" });
  await write({ "b.txt": "second\n" }, started.inCopy);
  const again = await started.deliver();
  expect(await read("a.txt")).toBe("mine\n");
  expect(await read("b.txt")).toBe("second\n");
  expect(again.delivery.changed.map(({ path }) => path).sort()).toEqual(["a.txt", "b.txt"]);
});

test("a subfolder of a repository takes the whole repository and works in the same subfolder", async () => {
  await repository({ "top.txt": "t\n", "web/a.txt": "a\n" });
  const started = await job(join(folder(), "web"));
  expect(started.work).toBe(join(started.inCopy, "web"));
  expect(await read("top.txt", started.inCopy)).toBe("t\n");
  await write({ "top.txt": "from the job\n" }, started.inCopy);
  await started.deliver();
  expect(await read("top.txt")).toBe("from the job\n");
});

test("a folder that is no repository is copied and delivered as well", async () => {
  await write({ "a.txt": "a\n" });
  await delivered((copy) => write({ "a.txt": "job\n" }, copy));
  expect(await read("a.txt")).toBe("job\n");
});

test("a tracked file that an ignore rule names is delivered", async () => {
  await repository({ "kept.log": "a\n" });
  await write({ ".gitignore": "*.log\n" });
  await delivered((copy) => write({ "kept.log": "job\n" }, copy));
  expect(await read("kept.log")).toBe("job\n");
});

test("two jobs on one project at the same time both arrive", async () => {
  await repository({ "a.txt": LETTERS });
  const [one, two] = [await job(), await job()];
  await write({ "a.txt": LETTERS.replace("a", "one"), "one.txt": "1\n" }, one.inCopy);
  await write({ "a.txt": LETTERS.replace("g", "two"), "two.txt": "2\n" }, two.inCopy);
  await Promise.all([one.deliver(), two.deliver()]);
  expect(await read("a.txt")).toBe(LETTERS.replace("a", "one").replace("g", "two"));
  expect([await read("one.txt"), await read("two.txt")]).toEqual(["1\n", "2\n"]);
});

test("one undo takes back a whole job, also after a second delivery", async () => {
  await repository({ "a.txt": "a\n" });
  const started = await delivered((copy) => write({ "a.txt": "first\n", "new.txt": "n\n" }, copy));
  await write({ "a.txt": "second\n" }, started.inCopy);
  await started.deliver();
  const store = undoStore(sessions());
  const { offers } = await listUndo(store, folder());
  await applyUndo(store, offers.undo!, { includesChanged: false });
  expect(await read("a.txt")).toBe("a\n");
  expect(existsSync(join(folder(), "new.txt"))).toBe(false);
  expect((await listUndo(store, folder())).offers.undo).toBeUndefined();
});

test("commits of a job go to a branch of their own, and the user's branch stays", async () => {
  await repository({ "a.txt": "a\n" });
  await write({ "mine.txt": "not committed\n" });
  const start = git(folder(), "rev-parse", "HEAD");
  const { delivery } = await delivered(async (copy) => {
    await write({ "a.txt": "committed\n" }, copy);
    git(copy, "add", "a.txt");
    git(copy, "commit", "--quiet", "-m", "from the job");
  });
  expect(delivery.branches).toEqual(["slash/task-1"]);
  expect(git(folder(), "log", "-1", "--format=%s", "slash/task-1")).toBe("from the job");
  expect(git(folder(), "rev-parse", "HEAD")).toBe(start);
  expect(await read("a.txt")).toBe("committed\n");
  expect(await read("mine.txt")).toBe("not committed\n");
});

test("a change in a repository inside the project is not taken over and keeps the copy", async () => {
  await repository({ "a.txt": "a\n" });
  await mkdir(join(folder(), "inner"));
  git(join(folder(), "inner"), "init", "--quiet");
  await write({ "inner/x.txt": "x\n" });
  git(join(folder(), "inner"), "add", "--all");
  git(join(folder(), "inner"), "commit", "--quiet", "-m", "x");
  const { delivery, holdsMore } = await delivered((copy) => write({ "inner/x.txt": "job\n" }, copy));
  expect(delivery.left).toEqual(["inner/"]);
  expect(await read("inner/x.txt")).toBe("x\n");
  expect(await holdsMore()).toBe(true);
});

test("a file over 5 MB that the job changed is named and keeps the copy", async () => {
  await repository({ "a.txt": "a\n" });
  const { delivery } = await delivered((copy) => write({ "big.bin": new Uint8Array(6 * 1024 * 1024) }, copy));
  expect(delivery.left).toEqual(["big.bin"]);
  expect(existsSync(join(folder(), "big.bin"))).toBe(false);
});

const planned = (from: string, isGlobal = false) => planJob({ folder: from, home: home(), isGlobal });

test("the home folder, the folders above it, / and the global conversation get no copy", async () => {
  const user = process.env.HOME!;
  for (const from of [user, join(user, ".."), "/"]) expect(await planned(from)).toEqual({ kind: "inPlace" });
  expect(await planned(folder(), true)).toEqual({ kind: "inPlace" });
});

test("a linked worktree gets no copy", async () => {
  await repository({ "a.txt": "a\n" });
  const linked = join(root(), "linked");
  git(folder(), "worktree", "add", "--quiet", linked);
  expect(await planned(linked)).toMatchObject({ kind: "inPlace", reason: expect.stringContaining("worktree") });
});

test("without the git program there is no copy", async () => {
  const path = process.env.PATH;
  process.env.PATH = "";
  try {
    expect(await planned(folder())).toEqual({ kind: "inPlace", reason: "git is not installed" });
  } finally {
    process.env.PATH = path;
  }
});

test("a copy that cannot be made leaves nothing behind", async () => {
  await repository({ "a.txt": "a\n" });
  chmodSync(join(folder(), "a.txt"), 0o000);
  try {
    await expect(job()).rejects.toThrow();
  } finally {
    chmodSync(join(folder(), "a.txt"), 0o644);
  }
  const copies = join(home(), "_copies");
  expect([...new Bun.Glob("*").scanSync({ cwd: copies, onlyFiles: false })]).toEqual([]);
});

test("a folder of the copy means the same folder of the project, for tasks that a job starts", async () => {
  await repository({ "web/a.txt": "a\n" });
  const plan = await planned(folder());
  if (plan.kind !== "copy") throw new Error("No copy");
  expect(projectFolderOf(plan, join(plan.copy, "web"))).toBe(join(folder(), "web"));
  expect(projectFolderOf(plan, "/elsewhere")).toBe("/elsewhere");
});
