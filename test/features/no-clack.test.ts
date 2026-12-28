import { expect, test } from "bun:test";
import { join } from "node:path";
import { createProject } from "~test/support/project.ts";
import { emulateScreen } from "~test/support/screen.ts";
import { startInTerminal } from "~test/support/terminal.ts";

const root = join(import.meta.dir, "..", "..");

test("nothing imports Clack or depends on it", async () => {
  for await (const file of new Bun.Glob("{src,test}/**/*.ts").scan({ cwd: root })) {
    expect(await Bun.file(join(root, file)).text()).not.toMatch(/^(import|\} from) .*"@clack/m);
  }
  expect(await Bun.file(join(root, "package.json")).text()).not.toContain("clack");
});

test("a full run on a terminal draws no Clack frame, and reads as one block per thing", async () => {
  const project = await createProject();
  try {
    const run = startInTerminal(project, ["look around"], { FAUX_SCRIPT: "files" });
    expect(await run.child.exited).toBe(0);
    expect(run.screen()).not.toMatch(/[◇◆]/);
    const screen = emulateScreen({ columns: 120, rows: 40 });
    screen.write(run.raw().replaceAll("\r\n", "\n"));
    expect(screen.text()).toStartWith(
      [
        `/ in ${project.folder} · alpha/small`,
        "",
        "● Wrote a file, read a file, edited a file, ran a command ✓",
        "├ Wrote note.txt",
        "├ Read note.txt",
        "├ Edited note.txt +1 -1",
        "│ 1 - first draft",
        "│ 1 + second draft",
        "└ Ran cat note.txt",
        "",
      ].join("\n"),
    );
    expect(screen.text()).not.toContain("\n\n\n");
    expect(screen.text()).toMatch(
      /\n\n● note\.txt new \+1 · \/ undo takes it back\n\n\S+ · \d+ MB · \d+% CPU · small · \d+K?\/128K · CH \d+%$/,
    );
  } finally {
    await project.remove();
  }
});
