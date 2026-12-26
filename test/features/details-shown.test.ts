import { expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { startInTerminal } from "~test/support/terminal.ts";
import { count, finished, project, showDetails, start, fauxCli } from "~test/support/details-run.ts";

setDefaultTimeout(20_000);

test("details are hidden by default, and nothing of them is drawn", async () => {
  const screen = await finished(start("think"));
  expect(screen).toContain("The answer.");
  expect(screen).not.toContain("First I look.");
  expect(await Bun.file(join(project.home, "settings.json")).exists()).toBe(false);
});

test("shown thinking stands above the answer, with one blank line between blocks", async () => {
  await showDetails();
  const screen = await finished(start("think"));
  expect(screen).toContain("\n\nFirst I look.\n\nThen I answer.\n\nThe answer.\n\n");
});

test("a showDetails that is not a boolean is a damaged settings file", async () => {
  await Bun.write(join(project.home, "settings.json"), '{"showDetails":"yes"}');
  const run = start("think");
  expect(await run.child.exited).toBe(1);
  expect(run.screen()).toContain("settings.json is damaged");
});

test("a shown command has its output under it", async () => {
  await showDetails();
  const screen = await finished(start("command"));
  expect(screen).toContain("● Ran printf 'one\\ntwo\\n' ✓\n│ one\n│ two\n\nDone with it.");
});

test("in a group each output belongs to its row, also for a failed command", async () => {
  await showDetails();
  const screen = await finished(start("group"));
  expect(screen).toContain(
    [
      "● Ran commands ✗ · 1 failed",
      "├ Ran echo alpha",
      "│ │ alpha",
      "├ Exited 3 printf 'x\\ny\\n'; exit 3",
      "│ │ x",
      "│ │ y",
      "└ Ran true",
      "",
      "Done with it.",
    ].join("\n"),
  );
});

test("long output keeps its first 20 and last 80 lines", async () => {
  await showDetails();
  const screen = await finished(start("lengthy"));
  expect(screen).toContain("│ 20\n… 312 lines more\n│ 333\n");
  expect(screen).toContain("│ 412\n\nDone with it.");
  expect(count(screen, "│ ")).toBe(100);
});

test("output taller than the window is written once and not rewritten", async () => {
  await showDetails();
  const screen = await finished(start("tall"));
  for (const line of ["1001", "1080", "2001", "2040", "2080", "3001", "3080"]) {
    expect(count(screen, `│ ${line}\n`)).toBe(1);
  }
  expect(count(screen, "Ran seq 3001 3080")).toBe(1);
});

test("output is cleaned, and wide characters wrap inside the bar", async () => {
  await showDetails();
  const run = start("escapes");
  const screen = await finished(run);
  expect(run.raw()).not.toContain("\x1b]0;");
  expect(screen).toContain("│ red a    b\n│ 漢");
  const wide = screen.split("\n").filter((line) => line.startsWith("│ 漢"));
  expect(wide).toHaveLength(2);
});

test("shown details go to the terminal only, piped stdout is the answer alone", async () => {
  await showDetails();
  const command = ["sh", "-c", `"${process.execPath}" "${fauxCli}" go > answer.txt`];
  const run = startInTerminal({ ...project, command }, [], { FAUX_SCRIPT: "think" });
  const screen = await finished(run);
  expect(screen).toContain("Then I answer.");
  expect(await Bun.file(join(project.folder, "answer.txt")).text()).toBe("The answer.\n");
});

test("without a terminal on stderr, nothing of the details appears", async () => {
  await showDetails();
  const { stdout, stderr } = await project.run("think", ["go"]);
  expect(stdout).toBe("The answer.\n");
  expect(stderr).not.toContain("First I look.");
});
