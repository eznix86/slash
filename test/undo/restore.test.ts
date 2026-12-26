import { expect, test } from "bun:test";
import { rm, stat, symlink, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openHistory } from "~/undo/history.ts";
import { applyUndo } from "~/undo/restore.ts";
import {
  freshProjectForEachTest,
  at,
  exists,
  findings,
  linked,
  listing,
  project,
  put,
  read,
  run,
  sh,
  store,
  undo,
} from "~test/support/undo.ts";

freshProjectForEachTest();

test("changed, created and deleted files are put back, with their line counts", async () => {
  await put("src/a.ts", "one\ntwo\n");
  await put("old.txt", "old\n");
  await run(async () => {
    await put("src/a.ts", "one\nthree\nfour\n");
    await put("made/deep/b.ts", "b\n");
    await unlink(at("old.txt"));
  });

  expect((await listing()).offers.undo!.findings.map(({ change }) => [change.path, change.lines])).toEqual([
    ["made/deep/b.ts", { added: 1, removed: 0 }],
    ["old.txt", { added: 0, removed: 1 }],
    ["src/a.ts", { added: 2, removed: 1 }],
  ]);
  expect(await undo()).toEqual({
    kind: "done",
    restored: ["made/deep/b.ts", "old.txt", "src/a.ts"],
    left: [],
    keptIn: expect.any(String),
  });
  expect(await read("src/a.ts")).toBe("one\ntwo\n");
  expect(await read("old.txt")).toBe("old\n");
  expect(await exists("made")).toBe(false);
});

test("bytes, executable bits and symlinks come back exactly, whatever the attributes say", async () => {
  const binary = Uint8Array.from({ length: 512 }, (_, index) => index % 256);
  await put(".gitattributes", "* text eol=lf filter=lfs ident\n");
  await put("crlf.txt", "a\r\nb\r\n$Id$\r\n");
  await put("data.bin", binary);
  await put("run.sh", "echo\n", 0o755);
  await symlink("crlf.txt", at("link"));
  await run(async () => {
    await put("crlf.txt", "a\n");
    await put("data.bin", "gone");
    await unlink(at("run.sh"));
    await unlink(at("link"));
    await symlink("data.bin", at("link"));
  });
  await undo();

  expect(await read("crlf.txt")).toBe("a\r\nb\r\n$Id$\r\n");
  expect(new Uint8Array(await Bun.file(at("data.bin")).arrayBuffer())).toEqual(binary);
  expect((await stat(at("run.sh"))).mode & 0o111).toBe(0o111);
  expect(await linked("link")).toBe("crlf.txt");
});

test("ignored files, node_modules and nested repositories are left as they are", async () => {
  await put(".gitignore", "secret.env\n");
  await put("secret.env", "before");
  await put("node_modules/x/index.js", "before");
  sh("git init -q nested");
  await put("nested/file", "before");
  await run(async () => {
    for (const path of ["secret.env", "node_modules/x/index.js", "nested/file", "kept.txt"]) await put(path, "after");
  });

  expect(await findings()).toEqual(["kept.txt ready"]);
});

test("a folder inside a repository follows the ignore rules above it", async () => {
  const sub = join(project.folder, "sub");
  sh("git init -q . && printf 'sub/*.log\\n' > .gitignore && mkdir sub");
  const { createRecorder } = await import("~/undo/recorder.ts");
  const one = createRecorder({
    store: store(),
    folder: sub,
    session: "one",
    isGlobal: false,
    warn: () => {},
  });
  await one.begin("x");
  await one.beforeChange("x");
  await put("sub/a.log", "log");
  await put("sub/a.txt", "text");
  await put("outside.txt", "text");
  await one.end();

  const history = await openHistory(store()).read();
  expect(history.runs[0]!.changes.map((change) => change.path)).toEqual(["a.txt"]);
});

test("the repository of the user is not touched", async () => {
  sh("git init -q . && git config user.email a@b && git config user.name a");
  await put("a.txt", "one\n");
  sh("git add a.txt && git commit -qm one && printf '#!/bin/sh\\ntouch hooked\\n' > .git/hooks/post-index-change");
  sh("chmod +x .git/hooks/post-index-change && echo two > staged && git add staged && rm -f hooked");
  const fingerprint = "find .git -type f | sort | xargs shasum";
  const before = sh(fingerprint);
  await run(() => put("a.txt", "two\n"));
  await undo();

  expect(sh(fingerprint)).toBe(before);
  expect(await exists("hooked")).toBe(false);
  expect(await read("a.txt")).toBe("one\n");
});

test("a file changed since the run is left alone unless it is included", async () => {
  await put("a.txt", "before");
  await put("b.txt", "before");
  await run(async () => {
    await put("a.txt", "run");
    await put("b.txt", "run");
  });
  await put("a.txt", "mine");

  expect(await findings()).toEqual(["a.txt changedSince", "b.txt ready"]);
  expect(await undo()).toEqual({
    kind: "done",
    restored: ["b.txt"],
    left: ["a.txt"],
    keptIn: expect.any(String),
  });
  expect(await read("a.txt")).toBe("mine");

  await undo({ direction: "back" });
  expect(await read("b.txt")).toBe("run");
  await undo({ includesChanged: true });
  expect(await read("a.txt")).toBe("before");
  await undo({ direction: "back" });
  expect(await read("a.txt")).toBe("mine");
});

test("a file that changed after the list was shown is not overwritten", async () => {
  await put("a.txt", "before");
  await run(() => put("a.txt", "run"));
  const offer = (await listing()).offers.undo!;
  await put("a.txt", "mine");

  expect(await applyUndo(store(), offer, { includesChanged: true })).toEqual({
    kind: "done",
    restored: [],
    left: ["a.txt"],
  });
  expect(await read("a.txt")).toBe("mine");
});

test("each undo goes one run further back, and taking back follows in reverse order", async () => {
  await put("a.txt", "0");
  await run(() => put("a.txt", "1"));
  await run(() => put("a.txt", "2"));

  await undo();
  expect(await read("a.txt")).toBe("1");
  await undo();
  expect(await read("a.txt")).toBe("0");
  expect((await listing()).offers.undo).toBeUndefined();
  await undo({ direction: "back" });
  await undo({ direction: "back" });
  expect(await read("a.txt")).toBe("2");
  expect((await listing()).offers.back).toBeUndefined();
});

test("an undo can be taken back after a new run, and a list from before that run is refused", async () => {
  await put("a.txt", "0");
  await run(() => put("a.txt", "1"));
  const stale = (await listing()).offers.undo!;
  await run(() => put("b.txt", "2"));
  expect(await applyUndo(store(), stale, { includesChanged: false })).toEqual({ kind: "outdated" });
  await undo();
  await run(() => put("c.txt", "3"));

  expect((await listing()).offers.back).toBeDefined();
});

test("a run that changed nothing is not kept, and the last twenty that did are", async () => {
  await run(() => {});
  expect((await listing()).offers.undo).toBeUndefined();
  for (let index = 1; index <= 22; index++) await run(() => put("a.txt", String(index)));

  const history = await openHistory(store()).read();
  expect(history.runs).toHaveLength(20);
  for (let index = 0; index < 20; index++) await undo();
  expect(await read("a.txt")).toBe("2");
}, 30_000);

test("a file over 5 MB is not kept and is named when it changed", async () => {
  await put("big.bin", new Uint8Array(5 * 1024 * 1024 + 1));
  await put("still.bin", new Uint8Array(5 * 1024 * 1024 + 1));
  await put("grows.txt", "small");
  await run(async () => {
    await put("big.bin", new Uint8Array(5 * 1024 * 1024 + 2));
    await put("grows.txt", new Uint8Array(5 * 1024 * 1024 + 1));
    await put("a.txt", "a");
  });

  const { run: last, findings: found } = (await listing()).offers.undo!;
  expect(last.skipped.toSorted()).toEqual(["big.bin", "grows.txt"]);
  expect(found.map((finding) => finding.change.path)).toEqual(["a.txt"]);
});

test("runs that work at the same time are marked", async () => {
  const { recorder } = await import("~test/support/undo.ts");
  const one = recorder({ session: "one" });
  const two = recorder({ session: "two" });
  for (const each of [one, two]) {
    await each.begin("x");
    await each.beforeChange("x");
  }
  await put("a.txt", "a");
  await one.end();
  await put("b.txt", "b");
  await two.end();

  const history = await openHistory(store()).read();
  expect(history.runs.map((each) => each.isShared)).toEqual([true, true]);
});

test("the store is readable by its owner only", async () => {
  await run(() => put("a.txt", "a"));
  expect((await stat(store())).mode & 0o777).toBe(0o700);
});

test("a store that cannot be written does not stop the run", async () => {
  await rm(join(project.home, "project"), { recursive: true, force: true });
  await writeFile(join(project.home, "project"), "in the way");
  const one = await run(() => put("a.txt", "a"));

  expect(one.warnings).toEqual([expect.stringContaining("The snapshot for undo failed")]);
});

test("an undo that stopped half way is finished by the next one, and both halves can be taken back", async () => {
  await put("a.txt", "a0");
  await put("b.txt", "b0");
  await run(async () => {
    await put("a.txt", "a1");
    await put("b.txt", "b1");
  });
  const history = openHistory(store());
  const record = await history.read();
  const last = record.runs[0]!;
  await undo();
  await put("b.txt", "b1");
  await history.write({ ...(await history.read()), runs: [last] });

  await undo();
  expect(await read("b.txt")).toBe("b0");
  await undo({ direction: "back" });
  expect([await read("a.txt"), await read("b.txt")]).toEqual(["a1", "b1"]);
});

test("a file that cannot be written is left and named", async () => {
  await put("locked/a.txt", "a0");
  await put("b.txt", "b0");
  await run(async () => {
    await put("locked/a.txt", "a1");
    await put("b.txt", "b1");
  });
  sh("chmod 500 locked");
  const outcome = await undo().finally(() => sh("chmod 700 locked"));

  expect(outcome).toEqual({
    kind: "done",
    restored: ["b.txt"],
    left: ["locked/a.txt"],
    keptIn: expect.any(String),
  });
  expect(await read("locked/a.txt")).toBe("a1");
});

test("cleaning the store loses nothing that a later run or undo needs", async () => {
  await put("kept.txt", "kept");
  await put("a.txt", "0");
  await run(() => put("a.txt", "1"));
  sh(`git --git-dir='${store()}/git' gc --quiet --prune=now`);
  await run(async () => {
    await put("kept.txt", "changed");
  });
  await undo();
  await undo();

  expect([await read("a.txt"), await read("kept.txt")]).toEqual(["0", "kept"]);
});

test("a symlinked folder is never written through", async () => {
  await put("dir/a.txt", "0");
  await run(() => put("dir/a.txt", "1"));
  sh(`mkdir ../elsewhere && echo 1 > ../elsewhere/a.txt && rm -rf dir && ln -s ../elsewhere dir`);

  expect(await findings()).toEqual(["dir/a.txt blocked"]);
});
