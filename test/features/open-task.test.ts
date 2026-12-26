import { expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import {
  background,
  comparable,
  openFirst,
  type Project,
  release,
  type Size,
  shown,
  useProjects,
} from "~test/support/open-task.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);
const newProject = useProjects();
const ENV = { FAUX_THINKING: "1" };
const ESCAPE = "\x1b";

async function prepared(details: boolean) {
  const project = await newProject();
  await Bun.write(join(project.home, "settings.json"), JSON.stringify({ showDetails: details }));
  return project;
}

const direct = (project: Project, script: string, size: Size) =>
  startInTerminal(project, ["-i", "go"], { ...ENV, FAUX_SCRIPT: script }, size);

test.each([
  [40, false],
  [80, false],
  [80, true],
  [120, true],
])("at %d columns with details %p an opened run looks like one without a host", async (columns, details) => {
  const size = { columns, rows: 60 };
  const [plain, hosted] = await Promise.all([prepared(details), prepared(details)]);
  const without = direct(plain, "opened", size);
  await background(hosted, "opened", ENV, size);
  await Bun.sleep(400);
  const opened = await openFirst(hosted, size);

  const running = /Running echo early[\s\S]*(• | {2})(Working|Thinking)/;
  await shown(without, running);
  await shown(opened, running);
  await Bun.sleep(200);
  expect(comparable(hosted, opened.display())).toBe(comparable(plain, without.display()));
  expect(opened.display()).toContain("Running");
  expect(opened.display().includes("First I look.")).toBe(details);
  expect(opened.display()).toMatch(/^[• ] Working \(\d+s\)/m);

  await Promise.all([release(plain), release(hosted)]);
  await Promise.all([shown(without, "Ask anything"), shown(opened, "Ask anything")]);
  expect(comparable(hosted, opened.display())).toBe(comparable(plain, without.display()));

  without.type(ESCAPE);
  opened.type(ESCAPE);
  expect(await Promise.all([without.child.exited, opened.child.exited])).toEqual([0, 0]);
});
