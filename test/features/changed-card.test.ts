import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createProject, finished } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);

const cli = join(import.meta.dir, "..", "support", "undo-cli.ts");

let project: Awaited<ReturnType<typeof createProject>>;
beforeEach(async () => {
  project = await createProject({ command: [process.execPath, cli] });
  await finished(project.start("heard", ["settings", "risky-actions", "off"]));
});
afterEach(() => project.remove());

function piped(script: string, command: string) {
  return finished(
    Bun.spawn([...project.command, "change it"], {
      cwd: project.folder,
      env: { ...project.env(script), CHANGE: command },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    }),
  );
}

test("piped, the card is on stderr above the measurements and stdout is the bare answer", async () => {
  const done = await piped("shell", "echo new > b.txt");

  expect(done.stdout).toBe("Done with it.\n");
  expect(done.stderr).toContain("\n● b.txt new +1 · / undo takes it back\n");
  expect(done.stderr.trimEnd().split("\n").at(-1)).toContain("CPU");
});

test("a run that changed nothing has no card, a failed one that did has it", async () => {
  expect((await piped("shell", "true")).stderr).not.toContain("●");

  const failed = await piped("breaks", "echo new > b.txt");
  expect(failed.stderr).toContain("● b.txt new +1 · / undo takes it back\n");
  expect(failed.exitCode).toBe(1);
});

test("in a chat over a socket the card is for that prompt only and says /undo", async () => {
  const chat = startInTerminal(project, ["-i", "change it"], { FAUX_SCRIPT: "twice", CHANGE: "echo new > b.txt" });
  await chat.shows("● b.txt new +1 · /undo takes it back");
  await chat.shows("›", 2);
  chat.type("a question\r");
  await chat.shows("CPU", 2);

  expect(chat.screen().split("takes it back")).toHaveLength(2);
  expect(existsSync(join(project.home, "host-pids"))).toBe(true);
  chat.type("\x04");
  await chat.child.exited;
});

test("a run stopped with Ctrl+C shows what it had changed", async () => {
  const run = startInTerminal(project, ["change it"], { FAUX_SCRIPT: "stays", CHANGE: "echo new > b.txt" });
  await run.shows("✓");
  run.type("\x03");
  await run.child.exited;

  expect(run.screen()).toContain("● b.txt new +1 · / undo takes it back");
});
