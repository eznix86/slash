import { expect, setDefaultTimeout, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { join } from "node:path";
import { freshProjectForEachTest, at, listing, project, put, read, run, store, undo } from "~test/support/undo.ts";

freshProjectForEachTest();

setDefaultTimeout(20_000);

const kept = () =>
  [...new Bun.Glob("*/**").scanSync({ cwd: join(store(), "kept"), dot: true })].map((path) =>
    fs.readFileSync(join(store(), "kept", path), "utf8"),
  );

const leftovers = () => [...new Bun.Glob("**/.slash-undo-aside-*").scanSync({ cwd: project.folder, dot: true })];

function onAnotherDisk() {
  const rename = fs.renameSync;
  return spyOn(fs, "renameSync").mockImplementation((from, to) => {
    if (String(to).startsWith(join(store(), "kept"))) {
      throw Object.assign(new Error("cross-device link not permitted"), { code: "EXDEV" });
    }
    rename(from, to);
  });
}

test("on another disk, what an undo overwrites is copied to kept", async () => {
  await put("a.txt", "before");
  await run(() => put("a.txt", "run"));
  using _disk = onAnotherDisk();

  expect(await undo()).toMatchObject({ restored: ["a.txt"] });
  expect([await read("a.txt"), kept(), leftovers()]).toEqual(["before", ["run"], []]);
});

test("on another disk, a save in place while the file is copied aside is not deleted", async () => {
  await put("a.txt", "before");
  await run(() => put("a.txt", "run"));
  using _disk = onAnotherDisk();
  const copy = fs.copyFileSync;
  using spy = spyOn(fs, "copyFileSync");
  spy.mockImplementationOnce((from, to, mode) => {
    copy(from, to, mode);
    fs.appendFileSync(from, " and saved");
  });

  expect(await undo()).toMatchObject({ restored: [], left: ["a.txt"] });
  expect([await read("a.txt"), leftovers()]).toEqual(["run and saved", []]);
});

test("on another disk, a copy that fails leaves the file where it was", async () => {
  await put("a.txt", "before");
  await run(() => put("a.txt", "run"));
  using _disk = onAnotherDisk();
  using spy = spyOn(fs, "copyFileSync");
  spy.mockImplementationOnce((_from, to) => {
    fs.writeFileSync(to, "r");
    throw new Error("no space left");
  });

  expect(await undo()).toMatchObject({ restored: [], left: ["a.txt"] });
  expect([await read("a.txt"), kept(), leftovers()]).toEqual(["run", [], []]);
});

test("a crash while a file is copied to another disk leaves it to be moved to kept at the next look", async () => {
  await put("d/a.txt", "before");
  await run(() => put("d/a.txt", "run"));
  const script = `
    import { spyOn } from "bun:test";
    import * as fs from "node:fs";
    import { applyUndo, listUndo } from "~/undo/restore.ts";
    const rename = fs.renameSync;
    spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (String(to).includes("/kept/")) throw Object.assign(new Error("EXDEV"), { code: "EXDEV" });
      rename(from, to);
    });
    spyOn(fs, "copyFileSync").mockImplementation((_from, to) => {
      fs.writeFileSync(to, "r");
      process.kill(process.pid, "SIGKILL");
    });
    const store = ${JSON.stringify(store())};
    const { offers } = await listUndo(store, ${JSON.stringify(project.folder)});
    await applyUndo(store, offers.undo, { includesChanged: false });
  `;
  const child = Bun.spawn([process.execPath, "-e", script], { cwd: `${import.meta.dir}/../..`, stderr: "inherit" });
  await child.exited;
  expect([child.signalCode, leftovers().length, fs.existsSync(at("d/a.txt"))]).toEqual(["SIGKILL", 1, false]);

  await listing();
  expect([kept(), leftovers()]).toEqual([["run"], []]);
});
