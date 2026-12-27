import { expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { startInTerminal } from "~test/support/terminal.ts";
import { count, finished, project, showDetails, start, fauxCli, paged } from "~test/support/details-run.ts";

setDefaultTimeout(20_000);

test.each([false, true])("with showDetails %p in an old file the chat stays short", async (shown) => {
  await showDetails(shown);
  const screen = await finished(start("think"));
  expect(screen).toContain("The answer.");
  expect(screen).not.toContain("First I look.");
});

test("a showDetails of any kind in an old file is no error", async () => {
  await Bun.write(join(project.home, "settings.json"), '{"showDetails":"yes"}');
  expect(await finished(start("think"))).toContain("The answer.");
});

test("the page has a command with its output, and each output of a group under its row", async () => {
  const page = await paged("group", "Done with it.");
  expect(page).toContain(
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

test("the output on the page keeps its first 20 and last 80 lines", async () => {
  const page = await paged("lengthy", "Done with it.", { columns: 120, rows: 200 });
  expect(page).toContain("│ 20\n… 312 lines more\n│ 333\n");
  expect(count(page, "│ ")).toBe(100);
});

test("output of 300 lines never reaches the main screen", async () => {
  const run = start("lengthy");
  const screen = await finished(run);
  expect(screen).not.toContain("│ ");
  expect(run.screen()).not.toContain("│ 333");
});

test("output on the page is cleaned, and wide characters wrap inside the bar", async () => {
  const page = await paged("escapes", "│ red");
  expect(page).toContain("│ red a    b\n│ 漢");
  expect(page.split("\n").filter((line) => line.startsWith("│ 漢"))).toHaveLength(2);
});

test("with details on in an old file, piped stdout is the answer alone", async () => {
  const command = ["sh", "-c", `"${process.execPath}" "${fauxCli}" go > answer.txt`];
  const run = startInTerminal({ ...project, command }, [], { FAUX_SCRIPT: "think" });
  const screen = await finished(run);
  expect(screen).toContain("alpha/small");
  expect(await Bun.file(join(project.folder, "answer.txt")).text()).toBe("The answer.\n");
});
