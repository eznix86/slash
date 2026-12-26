import { expect, setDefaultTimeout, spyOn, test } from "bun:test";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { stat, truncate, unlink } from "node:fs/promises";
import { join } from "node:path";
import {
  freshProjectForEachTest,
  at,
  exists,
  findings,
  listing,
  put,
  read,
  run,
  store,
  undo,
} from "~test/support/undo.ts";

freshProjectForEachTest();

setDefaultTimeout(20_000);

const kept = () => join(store(), "kept");

function savedFiles() {
  return Object.fromEntries(
    [...new Bun.Glob("*/**").scanSync({ cwd: kept(), dot: true })].map((path) => [
      path.slice(path.indexOf("/") + 1),
      `${(lstatSync(join(kept(), path)).mode & 0o777).toString(8)} ${readFileSync(join(kept(), path), "utf8")}`,
    ]),
  );
}

test("what an undo overwrites or removes is kept with its mode, readable by the owner only", async () => {
  await put("a.txt", "before", 0o644);
  await run(async () => {
    await put("a.txt", "run");
    await put("d/made.sh", "made", 0o700);
  });
  await put("a.txt", "mine", 0o600);
  const outcome = await undo({ includesChanged: true });

  expect(savedFiles()).toEqual({ "a.txt": "600 mine", "d/made.sh": "700 made" });
  expect(outcome).toMatchObject({ keptIn: expect.stringContaining(kept()) });
  expect((await stat(kept())).mode & 0o777).toBe(0o700);
});

test("a file that cannot be kept is left alone", async () => {
  await put("a.txt", "before");
  await run(async () => {
    await put("a.txt", "run");
    await put("b.txt", "made");
  });
  writeFileSync(kept(), "in the way");
  const outcome = await undo().catch((error: unknown) => error);

  expect([await read("a.txt"), await read("b.txt")]).toEqual(["run", "made"]);
  expect(outcome).toMatchObject({ kind: "done", restored: [], left: ["a.txt", "b.txt"] });
});

test("an undo can be taken back after a new run, while the file is as the undo left it", async () => {
  await put("a.txt", "0");
  await put("b.txt", "0");
  await run(async () => {
    await put("a.txt", "1");
    await put("b.txt", "1");
  });
  await undo();
  await run(() => put("c.txt", "new"));
  await put("b.txt", "mine");

  await undo({ direction: "back" });
  expect([await read("a.txt"), await read("b.txt"), await read("c.txt")]).toEqual(["1", "mine", "new"]);
  await undo();
  expect(await exists("c.txt")).toBe(false);
});

test("a file that grew past the limit is moved aside when it is included", async () => {
  await put("a.txt", "before");
  await run(() => put("a.txt", "run"));
  await truncate(at("a.txt"), 6 * 1024 * 1024);
  const inode = lstatSync(at("a.txt")).ino;

  await undo({ includesChanged: true });
  expect(await read("a.txt")).toBe("before");
  const [moved] = [...new Bun.Glob("*/a.txt").scanSync(kept())];
  expect(lstatSync(join(kept(), moved!)).ino).toBe(inode);
  await undo({ direction: "back" });
  expect((await stat(at("a.txt"))).size).toBe(6 * 1024 * 1024);
});

const monthAgo = () => new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);

test("kept files go after 30 days, at the next run, once no undo can take them back", async () => {
  await put("a.txt", "0");
  await run(() => put("a.txt", "1"));
  await undo();
  const [named] = readdirSync(kept());
  mkdirSync(join(kept(), "stale"));
  for (const name of [named!, "stale"]) utimesSync(join(kept(), name), monthAgo(), monthAgo());
  mkdirSync(join(kept(), "recent"));
  await run(() => put("b.txt", "new"));
  expect(readdirSync(kept()).toSorted()).toEqual([named!, "recent"].toSorted());

  await undo({ direction: "back" });
  await run(() => put("c.txt", "new"));
  expect(existsSync(join(kept(), named!))).toBe(false);
});

test("an undo whose kept files were removed by hand is not offered to be taken back", async () => {
  await put("a.txt", "0");
  await run(() => put("a.txt", "1"));
  await undo();
  rmSync(kept(), { recursive: true });
  await run(() => unlink(at("a.txt")));

  expect((await listing()).offers.back).toBeUndefined();
  expect(await findings()).toEqual(["a.txt ready"]);
});

test("a link in kept that leads nowhere does not stop the next run from being recorded", async () => {
  mkdirSync(kept(), { recursive: true });
  symlinkSync("nowhere", join(kept(), "dangling"));
  await put("a.txt", "0");
  const one = await run(() => put("a.txt", "1"));

  expect([one.warnings, await findings()]).toEqual([[], ["a.txt ready"]]);
});

test("what the last undo can still take back stays when the clock jumps ahead", async () => {
  await put("a.txt", "0");
  await run(() => put("a.txt", "1"));
  await undo();
  using clock = spyOn(Date, "now");
  clock.mockReturnValue(new Date().getTime() + 40 * 24 * 60 * 60 * 1000);
  await run(() => put("b.txt", "new"));

  await undo({ direction: "back" });
  expect(await read("a.txt")).toBe("1");
});
