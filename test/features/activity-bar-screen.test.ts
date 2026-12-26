import { expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { isAlive, until } from "~test/support/background.ts";
import { BAR_CLI, command, DOWN, ESC, gated, useBar } from "~test/support/bar.ts";
import { pidsIn } from "~test/support/jobs.ts";
import { emulateScreen } from "~test/support/screen.ts";

setDefaultTimeout(40_000);
const { project, open, start, shell } = useBar();

const OPENS = "enter opens · x twice stops · esc back";
const MAIN_SCREEN = "\x1b[?1049l";
const answer = Array.from({ length: 40 }, (_, index) => `word${index}`).join(" ");

function said(run: ReturnType<typeof start>, part: string, from: number) {
  return until(() => (run.raw().includes(part, from) ? true : undefined)).catch(() => {
    throw new Error(`Never wrote ${JSON.stringify(part)}: ${JSON.stringify(run.raw().slice(from).slice(-1500))}`);
  });
}

const count = (text: string, part: string) => text.split(part).length - 1;

test("nothing drawn while a view is open is replayed after it", async () => {
  const run = start(["-i", "go"], [{ calls: [command(gated())] }, { gate: "never", text: "No." }]);
  await run.shown(/1 command +↓ open/);
  run.type(DOWN);
  await run.shown(/echo .* [3-9]s\n/);
  run.type(ESC);
  await run.shown(/^(?![\s\S]*enter opens)[\s\S]*Thinking \([1-9]s\)[\s\S]*↓ open/);
  const after = run.raw().slice(run.raw().lastIndexOf(MAIN_SCREEN));
  expect(after).not.toContain("(1s)");
  expect(after.length).toBeLessThan(2000);
});

test("after a resize inside a view the main screen is whole", async () => {
  const line = `echo step-one ${"and on ".repeat(12)}; touch ran-one`;
  const steps = [
    { calls: [command(gated())] },
    { gate: "first", calls: [["bash", { command: line }] as [string, object]] },
    { gate: "second", text: answer },
  ];
  const run = start(["-i", "go"], steps, { JOB_CONTROL: "on" });
  await run.shown(/1 command +↓ open/);
  run.type(DOWN);
  await run.shown(OPENS);
  await open("first");
  await until(() =>
    Bun.file(join(project().folder, "ran-one"))
      .exists()
      .then((is) => is || undefined),
  );
  await run.shown(OPENS);
  run.type("\x1b[B");
  await run.shown(/› echo/);
  const at = run.raw().length;
  run.child.terminal!.resize(50, 40);
  await said(run, "\x1b[2J", at);
  run.type(ESC);
  await said(run, MAIN_SCREEN, at);
  await open("second");
  await said(run, "sk anything", run.raw().lastIndexOf(MAIN_SCREEN));
  await said(run, "↓ open", run.raw().lastIndexOf("sk anything"));

  const emulator = emulateScreen({ columns: 120, rows: 40 });
  emulator.write(run.raw().slice(0, at).replaceAll("\r\n", "\n"));
  emulator.resize(50, { reflows: true });
  emulator.write(run.raw().slice(at).replaceAll("\r\n", "\n"));
  const main = emulator.text();
  const flat = main.replaceAll(/\s+/g, "");
  for (const once of ["›go", "Ranechostep-one", "word0word1word2", "word38word39", "↓open", "Askanything"]) {
    expect([once, count(flat, once)]).toEqual([once, 1]);
  }
  expect(main).not.toContain("Thinking");
});

test("sigterm during a run leaves no bar above the shell prompt", async () => {
  const run = start(["go"], [{ calls: [command(gated())] }, { gate: "never", text: "No." }]);
  await run.shown(/Ran echo[\s\S]*1 command +↓ open/);
  run.child.kill("SIGTERM");
  await run.child.exited;
  expect(run.display()).toContain("Ran echo");
  expect(run.display()).not.toContain("↓ open");
});

test("ctrl+b in a view goes back first, and sends the chat away on the next press", async () => {
  const run = start(["-i", "go"], [{ calls: [command(gated())] }, { text: "Started." }], { JOB_CONTROL: "on" });
  await run.shown(/% CPU[\s\S]*↓ open/);
  run.type(DOWN);
  await run.shown(OPENS);
  run.type("\x02");
  await run.shown(/^(?![\s\S]*enter opens)[\s\S]*Ask anything[\s\S]*↓ open/);
  expect(run.child.exitCode).toBeNull();
  run.type("\x02");
  expect(await run.child.exited).toBe(0);
  expect(run.display()).toContain("goes on in the background");
  expect(pidsIn(project()).every(isAlive)).toBe(true);
  await open("go");
});

test("ctrl+z in a view goes back and suspends, and fg returns to the prompt", async () => {
  const run = shell([{ calls: [command(gated())] }, { text: "Started." }]);
  run.type(`${BAR_CLI} -i go\r`);
  await run.shown(/% CPU[\s\S]*↓ open/);
  run.type(DOWN);
  await run.shown(OPENS);
  run.type("\x1a");
  await run.shown("Stopped");
  expect(run.display()).not.toContain("enter opens");
  const stopped = run.raw().length;
  run.type("fg\r");
  await run.shown(/fg\n[\s\S]*↓ open/);
  run.type(DOWN);
  await run.shown(OPENS);
  run.type(ESC);
  await run.shown(/^(?![\s\S]*enter opens)[\s\S]*↓ open/);
  run.type("\x04");
  await run.shown("Ctrl+D again stops 1 command");
  run.type("\x04");
  await run.shown(/Stopped 1 command[\s\S]*\$\s*$/);
  expect(run.raw().length).toBeGreaterThan(stopped);
  run.type("exit\r");
  await run.child.exited;
});
