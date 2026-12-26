import { expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { chmodSync, readdirSync } from "node:fs";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as histories from "~/undo/history.ts";
import * as snapshots from "~/undo/snapshot.ts";
import { applyUndo, listUndo } from "~/undo/restore.ts";
import {
  freshProjectForEachTest,
  at,
  exists,
  findings,
  listing,
  project,
  put,
  read,
  recorder,
  run,
  sh,
  store,
  undo,
} from "~test/support/undo.ts";

freshProjectForEachTest();

setDefaultTimeout(20_000);

async function withGit<T>(script: string, work: () => Promise<T>) {
  const bin = join(project.root, "bin");
  await mkdir(bin, { recursive: true });
  await writeFile(join(bin, "git"), `#!/bin/sh\n${script}\nexec '${Bun.which("git")}' "$@"\n`);
  chmodSync(join(bin, "git"), 0o755);
  const before = process.env.PATH;
  process.env.PATH = `${bin}:${before}`;
  try {
    return await work();
  } finally {
    process.env.PATH = before;
  }
}

test("what a run wrote stays when the file it came from was too big to keep", async () => {
  await put("hero.png", new Uint8Array(8 * 1024 * 1024));
  await run(() => sh("head -c 100 hero.png > hero.webp && rm hero.png"));

  expect(await findings()).toEqual(["hero.webp onlyCopy"]);
});

test("a save during the snapshot is not taken for the work of the run", async () => {
  await put("a.txt", "0\n");
  const take = snapshots.takeSnapshot;
  using spy = spyOn(snapshots, "takeSnapshot");
  spy.mockImplementationOnce(async (...args) => {
    const taken = await take(...args);
    await put("a.txt", "0\nmine\n");
    return taken;
  });
  await run(() => sh("echo agent >> a.txt"));

  expect(await findings()).toEqual(["a.txt besideRun"]);
});

test("a save just before a tool works is not forgotten by the next tool", async () => {
  await put("a.txt", "0\n");
  const open = histories.openHistory;
  let saves = false;
  using spy = spyOn(histories, "openHistory");
  spy.mockImplementation((directory) => {
    const history = open(directory);
    return {
      ...history,
      async noteStrangers(...args) {
        const noted = await history.noteStrangers(...args);
        if (saves) await put("a.txt", "0\nmine\n");
        saves = false;
        return noted;
      },
    };
  });
  const one = recorder();
  await one.begin("x");
  saves = true;
  await one.beforeChange("x");
  one.afterChange("change");
  await one.beforeChange("x");
  sh("echo agent >> a.txt");
  one.afterChange("change");
  await one.end();

  expect(await findings()).toEqual(["a.txt besideRun"]);
});

test("a copy of an ignored file that the run removed is left alone", async () => {
  await put(".gitignore", "secret.env\n");
  await put("secret.env", "KEY=mine\n");
  await run(() => sh("cp secret.env plain.txt && rm secret.env"));

  await undo();
  expect(await read("plain.txt")).toBe("KEY=mine\n");
});

test("what a take back left alone can still be taken back", async () => {
  await put("a.txt", "0");
  await put("b.txt", "0");
  await run(async () => {
    await put("a.txt", "1");
    await put("b.txt", "1");
  });
  await put("a.txt", "mine");
  await undo({ includesChanged: true });
  await put("b.txt", "touched");
  await undo({ direction: "back" });
  expect([await read("a.txt"), await read("b.txt")]).toEqual(["mine", "touched"]);

  await put("b.txt", "0");
  await undo({ direction: "back" });
  expect(await read("b.txt")).toBe("1");
});

test("an undo whose history cannot be written at the end can still be taken back", async () => {
  await put("a.txt", "0");
  await run(() => put("a.txt", "1"));
  const open = histories.openHistory;
  {
    using spy = spyOn(histories, "openHistory");
    spy.mockImplementation((directory) => {
      const history = open(directory);
      return {
        ...history,
        write: async (record) => {
          if ((await read("a.txt")) === "0") throw new Error("disk full");
          return history.write(record);
        },
      };
    });
    expect(await undo().catch((error: Error) => error.message)).toBe("disk full");
  }

  await undo();
  await undo({ direction: "back" });
  expect(await read("a.txt")).toBe("1");
});

test("a command that still works when the next run starts belongs to that run as well", async () => {
  await put("a.txt", "0");
  const one = recorder();
  await one.begin("first");
  const done = await one.working("command:1");
  await one.begin("second");
  await put("a.txt", "written later");
  done();
  await one.end();

  expect(await findings()).toEqual(["a.txt ready"]);
});

test("a file that the user deletes between two tools is left deleted", async () => {
  await put("mine.txt", "0");
  const one = recorder();
  await one.begin("x");
  await one.beforeChange("x");
  sh("echo agent > made.txt");
  one.afterChange("change");
  await unlink(at("mine.txt"));
  await one.beforeChange("x");
  one.afterChange("change");
  await one.end();

  expect(await findings()).toContain("mine.txt besideRun");
  await undo();
  expect(await exists("mine.txt")).toBe(false);
});

test("thousands of changed files are read back without going over the command line limit", async () => {
  const name = (index: number) => `${"long-name-".repeat(20)}${index}`;
  for (let index = 0; index < 6000; index++) await Bun.write(at(name(index)), "0");
  const limits = { files: 20_000, milliseconds: 30_000 };
  const one = await run(() => Promise.all(Array.from({ length: 6000 }, (_, index) => put(name(index), "1"))), {
    limits,
  });

  expect(one.warnings).toEqual([]);
  expect((await listing()).offers.undo!.findings).toHaveLength(6000);
}, 60_000);

test("a snapshot that is killed leaves no half pack behind", async () => {
  await put("a.txt", "0");
  await run(() => put("a.txt", "1"));
  await put("b.txt", "new");
  const script = `case "$*" in *update-index*--add*) : > "$GIT_DIR/objects/pack/tmp_pack_left"; exec sleep 30 ;; esac`;
  await withGit(script, () => run(() => {}, { limits: { files: 100, milliseconds: 3000 } }));

  expect(readdirSync(join(store(), "git", "objects", "pack")).filter((name) => name.startsWith("tmp_"))).toEqual([]);
});

test("a list of changes that takes too long before a tool makes the run doubtful", async () => {
  await put("a.txt", "0");
  const script = `case "$*" in *"ls-files -z --modified"*) exec sleep 30 ;; esac`;
  await withGit(script, () => run(() => put("a.txt", "1"), { limits: { files: 100, milliseconds: 3000 } }));

  expect(await findings()).toEqual(["a.txt besideRun"]);
});

test("a last run with only doubtful files does not hide the run before", async () => {
  await put("a.txt", "0");
  await put("b.txt", "0");
  await run(() => put("a.txt", "1"));
  await run(() => put("b.txt", "1"));
  await put("b.txt", "mine");
  const older = (await listUndo(store(), project.folder, { past: 1 })).offers.undo!;
  await applyUndo(store(), older, { includesChanged: false });

  expect([await read("a.txt"), await read("b.txt")]).toEqual(["0", "mine"]);
});

test("a take back is not held up by another file that was saved since", async () => {
  await put("a.txt", "0");
  await run(async () => {
    await put("a.txt", "1");
    await put("made.txt", "made");
  });
  await undo();
  await put("made.txt", "mine");

  await undo({ direction: "back" });
  expect([await read("a.txt"), await read("made.txt")]).toEqual(["1", "mine"]);
});

test("a take back reverses the last undo only, not what an earlier take back left", async () => {
  await put("a.txt", "0");
  await put("b.txt", "0");
  await run(async () => {
    await put("a.txt", "1");
    await put("b.txt", "1");
  });
  await undo();
  await put("b.txt", "mine");
  await undo({ direction: "back" });
  await put("b.txt", "0");

  await undo();
  await undo({ direction: "back" });
  expect([await read("a.txt"), await read("b.txt")]).toEqual(["1", "0"]);
});

test("thousands of folders that are ignored in part do not break the snapshot", async () => {
  await put(".gitignore", "*.log\n");
  const name = (index: number) => `${"long-name-".repeat(20)}${index}`;
  for (let index = 0; index < 6000; index++) await Bun.write(at(`${name(index)}/x.log`), "0");
  const one = await run(() => put("a.txt", "1"), { limits: { files: 20_000, milliseconds: 60_000 } });

  expect(one.warnings).toEqual([]);
  expect(await findings()).toEqual(["a.txt ready"]);
}, 120_000);
