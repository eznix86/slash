import { expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { rm, stat, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as files from "~/undo/file-state.ts";
import * as histories from "~/undo/history.ts";
import { createRecorder } from "~/undo/recorder.ts";
import { isHeld } from "~/support/lock.ts";
import { applyUndo, listUndo } from "~/undo/restore.ts";
import {
  freshProjectForEachTest,
  at,
  exists,
  linked,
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

const kinds = async () =>
  (await listing()).offers.undo?.findings.map(({ change, kind }) => `${change.path} ${kind}`).toSorted();

const history = () => histories.openHistory(store()).read();

test("a file the ignore rules hid before the run is never deleted by enter alone", async () => {
  await put(".gitignore", ".env\n");
  await put(".env", "KEY=mine\n");
  await run(() => sh("echo dist > .gitignore && cp .env .env.new && echo MORE=1 >> .env.new && mv .env.new .env"));

  expect(await kinds()).toContain(".env mayBeOlder");
  await undo();
  expect(await read(".env")).toBe("KEY=mine\nMORE=1\n");
});

test("a renamed ignored file is left alone", async () => {
  await put(".gitignore", "secret.env\n");
  await put("secret.env", "mine");
  await run(() => sh("mv secret.env plain.txt"));

  await undo();
  expect(await read("plain.txt")).toBe("mine");
});

test("what a removed nested repository held is left alone", async () => {
  sh("git init -q nested && echo mine > nested/file");
  await run(() => sh("rm -rf nested/.git"));

  await undo();
  expect(await read("nested/file")).toBe("mine\n");
});

test("after a run that was cut off, nothing is put back without i", async () => {
  await put("a.txt", "before");
  const script = `
    import { createRecorder } from "~/undo/recorder.ts";
    const run = createRecorder({ store: ${JSON.stringify(store())}, folder: ${JSON.stringify(project.folder)}, session: "one", isGlobal: false, warn: console.error });
    await run.beforeChange("dies");
    process.kill(process.pid, "SIGKILL");
  `;
  await Bun.spawn([process.execPath, "-e", script], {
    cwd: `${import.meta.dir}/../..`,
    stderr: "inherit",
  }).exited;
  await put("a.txt", "days of work");

  await undo();
  expect(await read("a.txt")).toBe("days of work");
  expect(await kinds()).toEqual(["a.txt cutOff"]);
});

test("a file saved or made beside the tools is left alone", async () => {
  await put("agent.txt", "0");
  await put("mine.txt", "0");
  const one = recorder();
  await one.begin("x");
  await one.beforeChange("x");
  await put("agent.txt", "1");
  one.afterChange?.("change");
  await put("mine.txt", "my save");
  await put("new.txt", "my note");
  await one.end();

  await undo();
  expect(await read("agent.txt")).toBe("0");
  expect(await read("mine.txt")).toBe("my save");
  expect(await read("new.txt")).toBe("my note");
});

test("a save between two tools stays beside the run when the second tool edits the file again", async () => {
  await put("a.txt", "0\n");
  const one = recorder();
  await one.begin("x");
  await one.beforeChange("x");
  sh("echo agent >> a.txt; echo agent > made.txt");
  one.afterChange?.("change");
  sh("echo mine >> a.txt; echo mine > note.txt");
  await one.beforeChange("x");
  sh("echo agent >> a.txt; mv note.txt moved.txt");
  one.afterChange?.("change");
  await one.end();

  await undo();
  expect(await read("a.txt")).toBe("0\nagent\nmine\nagent\n");
  expect(await read("moved.txt")).toBe("mine\n");
  expect(await exists("made.txt")).toBe(false);
});

test("a save while a long command works counts as the change of the command", async () => {
  await put("a.txt", "0");
  await run(() => put("a.txt", "saved while bash slept"));

  await undo();
  expect(await read("a.txt")).toBe("0");
});

test("a folder that the run turned into a link to its copy loses neither copy", async () => {
  await put("src/a", "mine");
  await run(() => sh("cp -r src lib && rm -rf src && ln -s lib src"));

  await undo();
  expect(await read("src/a")).toBe("mine");
  expect(await exists("lib")).toBe(false);
  await undo({ direction: "back" });
  expect([await linked("src"), await read("lib/a")]).toEqual(["lib", "mine"]);
});

test("a folder that becomes a link, and a link that becomes a folder, keep the snapshots working", async () => {
  await put("src/a", "mine");
  const there = await run(() => sh("mv src lib && ln -s lib src"));
  const back = await run(() => sh("rm src && mv lib src && echo more > src/b"));

  expect([...there.warnings, ...back.warnings]).toEqual([]);
  expect((await history()).runs).toHaveLength(2);
  await undo({ includesChanged: true });
  expect([await linked("src"), await read("lib/a")]).toEqual(["lib", "mine"]);
  await undo({ includesChanged: true });
  expect(await read("src/a")).toBe("mine");
  expect(await exists("lib")).toBe(false);
});

test("nothing is put back while a run works in the folder", async () => {
  await put("a.txt", "0");
  await run(() => put("a.txt", "1"));
  const offer = (await listing()).offers.undo!;
  const open = recorder({ session: "two" });
  await open.begin("fix the login test");

  expect(await applyUndo(store(), offer, { includesChanged: false })).toMatchObject({
    kind: "busy",
    run: { title: "fix the login test" },
  });
  expect(await read("a.txt")).toBe("1");
  await open.end();
  await undo();
  expect(await read("a.txt")).toBe("0");
});

test("a save between the check and the write is not overwritten", async () => {
  await put("a.txt", "0");
  await put("b.txt", "0");
  await run(async () => {
    await put("a.txt", "1");
    await put("b.txt", "1");
  });
  const offer = (await listing()).offers.undo!;
  const replace = files.replaceFile;
  using spy = spyOn(files, "replaceFile");
  spy.mockImplementation(async (...args) => {
    await put("b.txt", "saved by the editor");
    return replace(...args);
  });

  expect(await applyUndo(store(), offer, { includesChanged: false })).toEqual({
    kind: "done",
    restored: ["a.txt"],
    left: ["b.txt"],
    keptIn: expect.any(String),
  });
  expect(await read("b.txt")).toBe("saved by the editor");
});

test("a deleted file comes back with its mode", async () => {
  await put("key", "secret", 0o600);
  await put("tool", "run", 0o700);
  await run(async () => {
    await unlink(at("key"));
    await unlink(at("tool"));
  });
  await undo();

  expect((await stat(at("key"))).mode & 0o777).toBe(0o600);
  expect((await stat(at("tool"))).mode & 0o777).toBe(0o700);
});

test("a last run with nothing to put back does not hide the run before", async () => {
  await put("a.txt", "0");
  await put("b.txt", "0");
  await run(() => put("a.txt", "1"));
  await run(() => put("b.txt", "1"));
  await put("b.txt", "0");

  await undo();
  await undo();
  expect(await read("a.txt")).toBe("0");
  await undo({ direction: "back" });
  expect(await read("a.txt")).toBe("1");
  expect((await history()).runs).toHaveLength(2);
});

const manyMore = () => sh("touch one two three four");

test("a folder that grows too big keeps the history it has", async () => {
  await put("a.txt", "0");
  await run(() => put("a.txt", "1"));
  await mkdirParent();
  manyMore();
  await run(() => {}, { limits: { files: 3, milliseconds: 2500 } });

  const record = await history();
  expect([record.coverage.kind, record.runs.length]).toEqual(["whole", 2]);
});

async function mkdirParent() {
  await rm(join(project.folder, ".git"), { recursive: true, force: true });
  Bun.spawnSync(["git", "init", "-q", project.root]);
}

test("the limits hold for every snapshot", async () => {
  await put("a.txt", "0");
  const limits = { files: 3, milliseconds: 2500 };
  await run(() => put("a.txt", "1"), { limits });
  manyMore();
  await run(() => put("a.txt", "2"), { limits });

  expect((await history()).runs.map((each) => each.reach)).toEqual(["usual", "partial"]);
});

test("the history is written under the lock, also after a failure", async () => {
  await run(() => put("a.txt", "a"));
  const open = histories.openHistory;
  const held: boolean[] = [];
  using spy = spyOn(histories, "openHistory");
  spy.mockImplementation((directory) => {
    const opened = open(directory);
    return {
      ...opened,
      write: (record) => {
        held.push(isHeld(join(directory, "lock")));
        return opened.write(record);
      },
      saveOpen: () => Promise.reject(new Error("disk full")),
    };
  });
  const warnings: string[] = [];
  const options = { store: store(), folder: project.folder, session: "one", isGlobal: false };
  await createRecorder({ ...options, warn: (message) => void warnings.push(message) }).begin("x");

  expect(warnings).toEqual(["The snapshot for undo failed: disk full"]);
  expect(held).toEqual([true]);
});

test("files that the user ignores for all projects are not kept", async () => {
  const config = join(project.root, "gitconfig");
  await writeFile(join(project.root, "ignored"), "*.secret\n");
  await writeFile(config, `[core]\n\texcludesFile = ${join(project.root, "ignored")}\n\tautocrlf = true\n`);
  const before = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = config;
  try {
    await run(async () => {
      await put("a.secret", "key");
      await put("a.txt", "a\r\n");
    });
  } finally {
    if (before === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = before;
  }

  expect((await history()).runs[0]!.changes.map((change) => change.path)).toEqual(["a.txt"]);
  expect(await read("a.txt")).toBe("a\r\n");
});

test("the only copy of a file that is not restored stays", async () => {
  await put("a", "mine");
  await run(() => sh("cp a b && rm a"));
  await put("a", "a new one");

  expect(await kinds()).toEqual(["a changedSince", "b onlyCopy"]);
  await undo();
  expect(await read("b")).toBe("mine");
});

test("a copy stays when the file it came from cannot be written back", async () => {
  await put("locked/a", "mine");
  await run(() => sh("cp locked/a b && rm locked/a && echo x > locked/keep"));
  sh("chmod 500 locked");
  await undo().finally(() => sh("chmod 700 locked"));

  expect(await read("b")).toBe("mine");
});

test("an ignored file that the run moved over another file is not overwritten", async () => {
  await put(".gitignore", "secret.env\n");
  await put("secret.env", "mine");
  await put("a.txt", "0");
  await run(() => sh("mv secret.env a.txt"));

  await undo();
  expect(await read("a.txt")).toBe("mine");
});

test("what a run copied or moved stays while the file it came from is not restored", async () => {
  await put("a", "mine");
  await put("b", "other");
  await run(() => sh("mv a b"));
  await put("a", "a new one");

  await undo();
  expect(await read("b")).toBe("mine");
});

test("a moved and edited file stays while the path it left is not restored", async () => {
  await put("a", "mine\n");
  await put("b", "other\n");
  await run(() => sh("mv a b && cp b c && echo more >> c && mv c b"));
  await put("a", "a new one");

  await undo();
  expect(await read("b")).toBe("mine\nmore\n");
});

test("in a linked worktree what .git/info/exclude ignores is not kept", async () => {
  const git = "git -c user.name=t -c user.email=t@t -c init.defaultBranch=main";
  sh(`${git} init -q ../main && ${git} -C ../main commit -q --allow-empty -m base`);
  sh(`${git} -C ../main worktree add -q ${project.folder}/tree`);
  sh("echo local.env >> ../main/.git/info/exclude");
  const folder = at("tree");
  const one = createRecorder({ store: store(), folder, session: "one", isGlobal: false, warn: console.error });
  await put("tree/local.env", "KEY=mine\n");
  await one.begin("x");
  await one.beforeChange("x");
  await put("tree/local.env", "KEY=changed\n");
  await put("tree/made.txt", "made\n");
  await one.end();

  const offer = (await listUndo(store(), folder)).offers.undo!;
  expect(offer.findings.map(({ change }) => change.path)).toEqual(["made.txt"]);
});
