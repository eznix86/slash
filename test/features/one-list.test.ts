import { expect, setDefaultTimeout, test } from "bun:test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { useBackground } from "~test/support/background.ts";
import { readUntil } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);
const { project, start, ended } = useBackground();

async function everyKind() {
  const other = join(project().root, "elsewhere");
  await mkdir(other);
  await project().run("report", ["g", "about monads"]);
  await project().run("report", ["idle over there"], other);
  await project().run("report", ["fix the login"]);
  await start("report", "write the changelog");
  await ended(1);
  const working = project().start("hang", ["new", "port the parser to the new grammar"], other);
  await readUntil(working.stderr, "model called");
  return working;
}

async function list(args: string[], columns: number) {
  const run = startInTerminal(project(), args, { NO_COLOR: "1" }, { columns, rows: 30 });
  await run.shows("esc close");
  return run;
}

test.each([100, 50])(
  "one list has both kinds, and other folders only for what works, at %i columns",
  async (columns) => {
    const working = await everyKind();
    try {
      const run = await list(["sessions"], columns);
      const screen = run.display();
      expect(screen).toMatch(/› +fix the login +just now · current/);
      expect(screen).toMatch(/1 +write the changelog +done \d\d:\d\d/);
      expect(screen).toMatch(/Other folders\n +port the parser[^\n]* working/);
      expect(screen).not.toContain("idle over there");
      expect(screen).not.toContain("about monads");
      expect(Math.max(...screen.split("\n").map((line) => Bun.stringWidth(line)))).toBeLessThanOrEqual(columns);
      expect(run.raw()).not.toMatch(/\x1b\[[\d;]*3\d/);
      run.type("\x1b");
      await run.child.exited;

      const tasks = await list(["tasks"], columns);
      expect(tasks.display()).toMatch(/› 1 +write the changelog/);
      tasks.type("chan");
      await tasks.shows("Filter: chan");
      await Bun.sleep(200);
      expect(tasks.display()).not.toContain("fix the login");
      tasks.type("\x1b");
      await tasks.child.exited;
    } finally {
      working.kill("SIGKILL");
      await working.exited;
    }
  },
);
