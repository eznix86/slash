import { expect, spyOn, test } from "bun:test";
import { describePlace } from "~/sessions/place.ts";
import { openHistory, undoStore } from "~/undo/history.ts";
import { createRecorder } from "~/undo/recorder.ts";
import { applyUndo, listUndo } from "~/undo/restore.ts";
import { showUndo, undoCommand } from "~/commands/undo.ts";
import type { UndoPages } from "~/console/prompts/undo-prompt.ts";
import { takeCoverageNews } from "~/undo/notes.ts";
import {
  freshProjectForEachTest,
  at,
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

const SMALL = { files: 3, milliseconds: 2500 };

test("a run that died is listed with all that changed since it began, and undone with i", async () => {
  await put("a.txt", "before");
  const script = `
    import { createRecorder } from "~/undo/recorder.ts";
    const run = createRecorder({ store: ${JSON.stringify(store())}, folder: ${JSON.stringify(project.folder)}, session: "one", isGlobal: false, warn: console.error });
    await run.begin("dies");
    await run.beforeChange("dies");
    await Bun.write(${JSON.stringify(at("a.txt"))}, "half");
    process.kill(process.pid, "SIGKILL");
  `;
  const child = Bun.spawn([process.execPath, "-e", script], {
    cwd: `${import.meta.dir}/../..`,
    stderr: "inherit",
  });
  await child.exited;
  expect(child.signalCode).toBe("SIGKILL");

  const offer = (await listing()).offers.undo!;
  expect(offer.run.isInterrupted).toBe(true);
  await undo();
  expect(await read("a.txt")).toBe("half");
  await undo({ includesChanged: true });
  expect(await read("a.txt")).toBe("before");
});

test("a folder with too many files keeps only what write and edit touch, and says it once", async () => {
  for (const name of ["a", "b", "c", "d"]) await put(name, "before");
  const one = recorder({ limits: SMALL });
  await one.begin("x");
  await one.beforeChange("x", at("a"));
  await put("a", "after");
  await put("b", "after");
  await one.end();

  expect(await findings()).toEqual(["a ready"]);
  expect((await listing()).isWhole).toBe(false);
  expect(await takeCoverageNews(store())).toBe(true);
  expect(await takeCoverageNews(store())).toBe(false);
});

test("a first snapshot that takes too long keeps only what write and edit touch", async () => {
  await put("a", "before");
  await run(() => put("a", "after"), { limits: { files: 100, milliseconds: 1 } });

  expect((await openHistory(store()).read()).coverage.kind).toBe("tooBig");
});

test("a touched file that did not exist is removed, and files outside the folder are not kept", async () => {
  const one = recorder({ limits: SMALL });
  for (const name of ["a", "b", "c", "d"]) await put(name, "x");
  await one.begin("x");
  await one.beforeChange("x", at("new.txt"));
  await one.beforeChange("x", `${project.root}/outside.txt`);
  await put("new.txt", "new");
  await Bun.write(`${project.root}/outside.txt`, "out");
  await one.end();

  expect(await findings()).toEqual(["new.txt ready"]);
});

async function pageShown() {
  let shown: UndoPages | undefined;
  const terminal = {
    note: () => {},
    confirmUndo: async (pages: UndoPages) => {
      shown = pages;
      return { kind: "close" };
    },
  };
  const sessions = `${project.home}/project`;
  await showUndo({ terminal } as never, { kind: "folder", cwd: project.folder, sessions } as never);
  return shown?.undo;
}

const SLOW = { files: 100, milliseconds: 1 };
const TOUCHED = "Only files changed with write and edit are kept here, not those changed by commands";

test("a run whose start snapshot took too long says that commands are not covered", async () => {
  await run(() => put("a", "first"));
  const one = recorder({ limits: SLOW });
  await one.begin("second");
  await one.beforeChange("second", at("b"));
  await put("b", "by write");
  sh("echo by-command > c");
  await one.end();

  const page = await pageShown();
  expect(page?.title).toEndWith("second");
  expect(page?.rows.map((row) => row.path)).toEqual(["b"]);
  expect(page?.notes).toEqual([TOUCHED]);
});

test("such a run is the last run also when it shows nothing, and the run before is one step further", async () => {
  await put("a", "before");
  await run(() => put("a", "first"));
  const one = recorder({ limits: SLOW });
  await one.begin("second");
  await one.beforeChange("second");
  sh("echo by-command > c");
  await one.end();

  const page = await pageShown();
  expect([page?.title.endsWith("second"), page?.rows, page?.passes]).toEqual([true, [], true]);
  expect(page?.notes).toEqual([TOUCHED]);
  expect(await undo()).toEqual({ kind: "passed" });
  await undo();
  expect(await read("a")).toBe("before");
});

test("with no run before, such a run does not offer to put anything back", async () => {
  const home = { directory: project.home };
  const { sessions } = await describePlace("folder", project.folder, home as never);
  const options = { store: undoStore(sessions), folder: project.folder, session: "one", isGlobal: false };
  const first = createRecorder({ ...options, warn: console.error });
  await first.begin("first");
  await first.beforeChange("first");
  await put("a", "first");
  await first.end();
  const offer = (await listUndo(options.store, project.folder)).offers.undo!;
  await applyUndo(options.store, offer, { includesChanged: false });
  const second = createRecorder({ ...options, limits: SLOW, warn: console.error });
  await second.begin("second");
  await second.beforeChange("second");
  await second.end();
  let written = "";
  using spy = spyOn(process.stdout, "write");
  spy.mockImplementation((text) => {
    written += String(text);
    return true;
  });
  const cwd = process.cwd();
  process.chdir(project.folder);
  try {
    const app = { terminal: { isInteractive: false }, home };
    await undoCommand(app as never, { place: "folder", direction: "undo", isConfirmed: false, past: 0 });
  } finally {
    process.chdir(cwd);
  }

  expect(written).toContain("Nothing to put back here");
  expect(written).not.toContain("puts these back");
});

const snapshotStore = () =>
  Bun.spawnSync(["git", "--git-dir", `${store()}/git`, "cat-file", "--batch-all-objects", "--batch"]).stdout.toString();

test("an ignored file that write touches is not kept where there is no full snapshot", async () => {
  await put(".gitignore", ".env\nmade.env\n");
  await put(".env", "KEY=before-secret\n");
  for (const name of ["a", "b", "c", "d"]) await put(name, "x");
  const one = recorder({ limits: SMALL });
  await one.begin("x");
  await one.beforeChange("x", at(".env"));
  await put(".env", "KEY=after-secret\n");
  await one.beforeChange("x", at("made.env"));
  await put("made.env", "KEY=made-secret\n");
  await one.end();

  expect(snapshotStore()).not.toContain("secret\n");
  const offer = (await listing()).offers.undo!;
  expect([offer.findings, offer.run.skipped.toSorted()]).toEqual([[], [".env", "made.env"]]);
});

test("a file that a repository inside the folder ignores is not kept either", async () => {
  sh("git init -q inner && echo .env > inner/.gitignore && echo mine.txt >> inner/.git/info/exclude");
  await put("inner/.env", "KEY=before-secret\n");
  await put("inner/mine.txt", "other-secret\n");
  await put("inner/code.ts", "before-code\n");
  for (const name of ["a", "b", "c", "d"]) await put(name, "x");
  const one = recorder({ limits: SMALL });
  await one.begin("x");
  for (const name of ["inner/.env", "inner/mine.txt", "inner/code.ts"]) {
    await one.beforeChange("x", at(name));
    await put(name, "after\n");
  }
  await one.end();

  expect(snapshotStore()).not.toContain("secret\n");
  expect(await findings()).toEqual(["inner/code.ts ready"]);
});
