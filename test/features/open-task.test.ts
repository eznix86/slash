import { expect, setDefaultTimeout, test } from "bun:test";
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

const direct = (project: Project, script: string, size: Size) =>
  startInTerminal(project, ["-i", "go"], { ...ENV, FAUX_SCRIPT: script }, size);

test.each([40, 80, 120])("at %d columns an opened run looks like one without a host", async (columns) => {
  const size = { columns, rows: 60 };
  const [plain, hosted] = await Promise.all([newProject(), newProject()]);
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
  expect(opened.display()).not.toContain("First I look.");
  expect(opened.display()).toMatch(/^[• ] Working \(\d+s\)/m);

  await Promise.all([release(plain), release(hosted)]);
  await Promise.all([shown(without, "Ask anything"), shown(opened, "Ask anything")]);
  expect(comparable(hosted, opened.display())).toBe(comparable(plain, without.display()));

  without.type(ESCAPE);
  opened.type(ESCAPE);
  expect(await Promise.all([without.child.exited, opened.child.exited])).toEqual([0, 0]);
});

test("in an opened background task, ctrl+o shows the page and gives the chat back", async () => {
  const project = await newProject();
  await background(project, "opened", ENV);
  const run = await openFirst(project);
  await shown(run, "Running echo early");
  run.type("\x0f");
  expect(await shown(run, /^Details\n[\s\S]*Running echo early/)).toContain("esc back");
  run.type("\x0f");
  await shown(run, /^(?!Details)[\s\S]*Running echo early/);
  await release(project);
  await shown(run, "Ask anything");
  run.type(ESCAPE);
  expect(await run.child.exited).toBe(0);
});
