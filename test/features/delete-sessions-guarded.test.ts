import { expect, setDefaultTimeout, test } from "bun:test";
import { existsSync } from "node:fs";
import { chmod, lstat, mkdir, readdir, readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { close, press, useSessions } from "~test/support/delete-sessions.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);
const DOWN = "\x1b[B";
const { project, directory, sessions, left, listing } = useSessions();

test("a deleted current session hands over to the newest remaining one", async () => {
  const [one, two] = await sessions("one", "two", "three");
  const pick = await listing();
  await press(pick, DOWN, "\r");
  await pick.child.exited;
  expect(await readFile(join(directory(), "current"), "utf8")).toBe(two!);

  const run = await listing();
  await press(run, "x", "x");
  await run.shows("Deleted: two");
  expect(existsSync(join(directory(), "current"))).toBe(false);
  expect(run.display()).toContain("  three  just now · 2 messages  current");
  expect(await left()).toContain(one!);
  await close(run);
});

test("in the chat the open session cannot be deleted, and another one can", async () => {
  await sessions("one", "two");
  const run = startInTerminal(project(), ["-i"], { FAUX_SCRIPT: "chat" });
  await run.shows("Ask anything");
  run.type("/sessions\r");
  await run.shows("esc cancel");
  await press(run, "x");
  expect(run.display()).toContain("› two  open now  current");
  await press(run, "x", "x");
  expect(await left()).toHaveLength(2);
  await press(run, DOWN, "x", "x");
  await run.shows("Deleted: one");
  expect(await left()).toHaveLength(1);
  run.type("\x1b");
  await Bun.sleep(200);
  run.type("\x1b");
  await run.child.exited;
});

test("another run in the folder keeps every session", async () => {
  await sessions("one", "two");
  const holder = startInTerminal(project(), ["-i"], { FAUX_SCRIPT: "chat" });
  await holder.shows("Ask anything");
  const [newest] = (await left()).reverse();

  const run = await listing();
  await press(run, "x", "x");
  await run.shows("Another run is working here");
  const script = await project().run("report", ["sessions", "delete", newest!]);
  expect(script).toMatchObject({ exitCode: 1, stderr: "/: Another run is working here\n" });
  expect(await left()).toHaveLength(2);
  await close(run);
  await close(holder);
});

test("sessions delete removes one session by id and nothing through a link", async () => {
  const [one, two] = await sessions("one", "two");
  const outside = join(project().root, "outside");
  await mkdir(outside);
  await writeFile(join(outside, "kept"), "kept");
  const linked = "2000-01-01T00-00-00-000Z";
  await symlink(outside, join(directory(), linked));
  await symlink(outside, join(directory(), one!, "link"));
  await mkdir(join(directory(), ".deleted-2001-01-01T00-00-00-000Z"));

  for (const id of [linked, "..", "../project", "nope", ".deleted-2001-01-01T00-00-00-000Z"]) {
    const refused = await project().run("report", ["sessions", "delete", id]);
    expect(refused).toMatchObject({ exitCode: 1, stderr: `/: Unknown session: ${id}. See / sessions.\n` });
  }
  const done = await project().run("report", ["s", "delete", one!]);
  expect(done).toMatchObject({ exitCode: 0, stderr: "Deleted: one\n", stdout: "" });
  expect((await readdir(directory())).filter((name) => /^[.\d]/.test(name)).sort()).toEqual([linked, two!]);
  expect((await lstat(join(directory(), linked))).isSymbolicLink()).toBe(true);
  expect(await readFile(join(outside, "kept"), "utf8")).toBe("kept");
});

test("a global session is deleted only through the global list", async () => {
  await project().run("report", ["g", "about monads"]);
  const global = join(project().home, "_global");
  const id = (await readdir(global)).find((name) => name.startsWith("2"))!;
  expect((await project().run("report", ["sessions", "delete", id])).exitCode).toBe(1);
  expect((await project().run("report", ["g", "sessions", "delete", id])).stderr).toBe("Deleted: about monads\n");
  expect(await readdir(global)).not.toContain(id);
});

test("a deletion that fails half way says so once and the list shows what is left", async () => {
  const [one, two] = await sessions("one", "two");
  const stuck = join(directory(), two!, "stuck");
  await mkdir(stuck);
  await writeFile(join(stuck, "file"), "");
  await chmod(stuck, 0o500);
  const hidden = join(directory(), `.deleted-${two}`);
  try {
    const run = await listing();
    await press(run, "x", "x");
    await run.shows("Partly deleted, files remain: two");
    expect(run.display()).not.toContain("› two");
    expect(run.display()).toContain("› one");
    expect(await left()).toEqual([one!]);
    await close(run);
  } finally {
    await chmod(join(hidden, "stuck"), 0o700);
  }
  await chmod(join(hidden, "stuck"), 0o500);
  const next = await project().run("report", ["sessions", "delete", one!]);
  expect(next).toMatchObject({ exitCode: 0, stderr: "Deleted: one\n" });
  await chmod(join(hidden, "stuck"), 0o700);
  await project().run("report", ["new", "three"]);
  const [three] = await left();
  await project().run("report", ["sessions", "delete", three!]);
  expect(existsSync(hidden)).toBe(false);
});

test("a session that cannot be moved away stays listed with one line", async () => {
  const [one] = await sessions("one");
  await writeFile(join(directory(), `.deleted-${one}`), "");
  const run = await listing();
  await press(run, "x", "x");
  await run.shows("Not deleted (ENOTDIR): one");
  expect(run.display()).toContain("› one");
  await close(run);
  const script = await project().run("report", ["sessions", "delete", one!]);
  expect(script).toMatchObject({ exitCode: 1, stderr: "/: Not deleted (ENOTDIR): one\n" });
  expect(await left()).toEqual([one!]);
});
