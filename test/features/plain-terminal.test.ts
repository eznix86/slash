import { afterEach, beforeEach, expect, test } from "bun:test";
import { createProject } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

let project: Awaited<ReturnType<typeof createProject>>;

beforeEach(async () => void (project = await createProject()));
afterEach(() => project.remove());

async function ran(args: string[], env: Record<string, string>, script = "report") {
  const run = startInTerminal(project, args, { FAUX_SCRIPT: script, ...env });
  await run.child.exited;
  return run;
}

const dumb = (args: string[], script?: string) => ran(args, { TERM: "dumb" }, script);

test.each([
  [["settings"], "Change one with / settings <name> <value>"],
  [["todos"], "Change it with / todos add <text>, done <id> or remove <id>"],
  [["memory"], "To change it, run / <what to remember or forget>"],
  [["sessions"], "Delete one with / sessions delete <id>"],
  [["tasks"], "Read one with / tasks read <n>, stop it with / tasks stop <n>"],
  [["cron"], "Remove one with / cron remove <id>"],
  [["models"], "Choose one with / settings model <provider/id>"],
  [["providers"], "Connect one with / providers in a full terminal"],
  [["machines"], "Use / machines add <name> or remove <name>"],
])("with TERM=dumb, %p is a plain list and says what to type", async (args, how) => {
  const run = await dumb(args);

  expect(run.child.exitCode).toBe(0);
  expect(run.screen()).toContain(`TERM=dumb shows no list to move in. ${how}`);
  expect(run.raw()).not.toContain("\x1b");
});

test("with TERM=dumb, a chat says what to type instead", async () => {
  const run = await dumb(["-i"]);

  expect(run.child.exitCode).toBe(1);
  expect(run.screen()).toContain("TERM=dumb shows no chat. Type / <prompt>: it goes on in the same conversation.");
});

test("with TERM=dumb, an answer is plain text without cursor moves", async () => {
  const run = await dumb(["hello"]);

  expect(run.child.exitCode).toBe(0);
  expect(run.screen()).toContain("small has seen 1: hello");
  expect(run.raw().replace(/\x1b\[\?2004[hl]/g, "")).not.toContain("\x1b");
});

test("with TERM=dumb, undo lists the files and says the command that puts them back", async () => {
  await project.run("files", ["write a note"]);

  const run = await dumb(["undo"]);

  expect(run.screen()).toContain("/ undo --yes puts these back");
  expect(run.raw()).not.toContain("\x1b");
});

test("with 16 colors, the selected row is bold and no other color is used", async () => {
  const run = startInTerminal(project, ["settings"], { TERM: "xterm", COLORTERM: "" });
  await run.shows("Chat by default");

  expect(run.raw()).toContain("\x1b[1m› Chat by default");
  expect(run.raw()).not.toMatch(/[34]8;[25];/);
  run.type("\x1b");
  await run.child.exited;
});
