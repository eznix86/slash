import { expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { startInTerminal } from "~test/support/terminal.ts";
import { CLI, COOKED, MODES, script, project, useShellProject } from "~test/support/shell-run.ts";

setDefaultTimeout(30_000);
useShellProject();

test.each([
  ["a success", "command", "", ""],
  ["an error", "fail", "", ""],
  ["SIGTERM", "hang", "", "kill"],
  ["ctrl+\\", "hang", "\x1c", ""],
  ["ctrl+c twice", "hang", "\x03\x03", ""],
])("the terminal is restored after %s", async (_name, faux, keys, kill) => {
  const run = script(`trap : INT QUIT; ${CLI} go; ${MODES}; echo "modes $((1+1))"`, faux);
  if (kill) {
    await run.shows("Thinking");
    await Bun.spawn(["pkill", "-TERM", "-P", String(run.child.pid), "-f", "faux-cli"]).exited;
  }
  if (keys) {
    await run.shows("Thinking");
    run.type(keys);
  }
  await run.shows("modes 2");
  expect(run.screen()).toContain(`${COOKED}modes 2`);
  expect(run.raw().lastIndexOf("\x1b[?2004l")).toBeGreaterThan(run.raw().lastIndexOf("\x1b[?2004h"));
  expect(run.raw().lastIndexOf("\x1b[?25h")).toBeGreaterThan(run.raw().lastIndexOf("\x1b[?25l"));
});

test("ctrl+\\ quits the run", async () => {
  const run = startInTerminal(project, ["go"], { FAUX_SCRIPT: "hang" });
  await run.shows("Thinking");
  run.type("\x1c");
  await run.child.exited;
  expect(run.child.signalCode).toBe("SIGQUIT");
});

test("ctrl+c reaches the script that runs the program, as from a terminal", async () => {
  const run = script(`trap 'echo "script got $((1+1))"' INT; ${CLI} go; echo "status $?"`, "hang");
  await run.shows("Thinking");
  run.type("\x03");
  await run.shows("status 130");
  expect(run.screen()).toContain("script got 2");
});

test("lines still start at the left while the keyboard is raw", async () => {
  const run = startInTerminal(project, ["go"], { FAUX_SCRIPT: "group" });
  expect(await run.child.exited).toBe(0);
  expect(run.raw()).toContain("\x1b[?2004h");
  expect(run.raw()).not.toMatch(/(?<!\r)\n/);
});

test("other keys are ignored in a single run", async () => {
  const run = startInTerminal(project, ["go"], { FAUX_SCRIPT: "running" });
  await run.shows("Running echo early");
  run.type("abc\r\x1b\x04");
  expect(await run.child.exited).toBe(0);
  expect(run.screen()).not.toContain("abc");
});

test("with stdin away from the terminal, no keys are read", async () => {
  const run = script(`${CLI} go </dev/null`, "running");
  await run.shows("Running echo early");
  run.type("\x0f\x0f");
  await run.shows("% CPU");
  expect(run.raw()).not.toContain("\x1b[?2004h");
  expect(run.screen()).not.toContain("ctrl+o");
  expect(await Bun.file(join(project.home, "settings.json")).exists()).toBe(false);
});
