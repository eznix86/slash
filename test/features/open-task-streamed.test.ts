import { expect, setDefaultTimeout, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { until } from "~test/support/background.ts";
import { background, comparable, openFirst, shown, useProjects } from "~test/support/open-task.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);
const newProject = useProjects();

test.each([40, 80, 120])("at %d columns a streamed answer is drawn so far at once, then live", async (columns) => {
  const size = { columns, rows: 400 };
  const [plain, hosted] = await Promise.all([newProject(), newProject()]);
  await background(hosted, "afterwards", {}, size);
  await Bun.sleep(1000);
  const opened = await openFirst(hosted, size);
  await shown(opened, /token40\s/);
  const first = opened.display();
  expect(first).toContain("● Ran echo kept-output");
  expect(first).not.toContain("token399");

  const without = startInTerminal(plain, ["-i", "go"], { FAUX_SCRIPT: "afterwards" }, size);
  await Promise.all([shown(without, "Ask anything"), shown(opened, "Ask anything")]);
  expect(comparable(hosted, opened.display())).toBe(comparable(plain, without.display()));
});

test("an exchange whose start left the view is shown from its question", async () => {
  const project = await newProject();
  await background(project, "endless");
  await until(() => existsSync(join(project.folder, "reached")) || undefined);
  const size = { columns: 120, rows: 40 };
  const opened = await openFirst(project, size);
  const screen = await shown(opened, "touch reached");
  expect(screen).toContain("› go\n");
  expect(screen.split("Ran true")).toHaveLength(61);
  expect(screen).not.toContain("earlier steps are not shown");
});
