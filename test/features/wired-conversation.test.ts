import { expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { createProject } from "~test/support/project.ts";
import { openLine } from "~test/support/steering-run.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(20_000);

const support = (file: string) => join(import.meta.dir, "..", "support", file);

const WIRES = [
  ["a queue of JSON", support("wired-cli.ts")],
  ["a socket", support("socket-cli.ts")],
] as const;

type Project = Awaited<ReturnType<typeof createProject>>;

const CTRL_C = "\x03";
const CTRL_T = "\x14";

function start(project: Project, script: string, args = ["go"]) {
  return startInTerminal(project, args, { FAUX_SCRIPT: script, FAUX_THINKING: "1" });
}

async function finished(run: ReturnType<typeof start>, code = 0) {
  expect(await run.child.exited).toBe(code);
  return run.display();
}

const release = (project: Project) => Bun.write(join(project.folder, "go"), "");

type Scenario = (project: Project) => Promise<string>;

async function compared(cli: string, scenario: Scenario, crossing: string[]) {
  const direct = await createProject();
  const wired = await createProject({ command: [process.execPath, cli] });
  try {
    await Promise.all([direct, wired].map((project) => Bun.write(join(project.folder, ".gitignore"), "go\n")));
    const [expected, actual] = await Promise.all(
      [direct, wired].map(async (project) => {
        const screen = await scenario(project);
        return screen
          .replaceAll(project.root, "<root>")
          .replace(/\S+ · \d+ MB · \d+% CPU/g, "<process>")
          .replace(/⚠ Retrying after: The host stopped.*\n/g, "")
          .replace(/\{"system"[\s\S]*?\]\}/g, (heard) => heard.replace(/\s+/g, "").replace(/\d+/, "<hash>"));
      }),
    );
    expect(actual).toBe(expected!);
    const calls = (await Bun.file(join(wired.home, "wired")).text()).split("\n");
    for (const name of ["watch", "submit", "settled", "markFigures", "close", ...crossing]) {
      expect(calls).toContain(name);
    }
    expect(await Bun.file(join(direct.home, "wired")).exists()).toBe(false);
    return actual!;
  } finally {
    await Promise.all([direct.remove(), wired.remove()]);
  }
}

test.concurrent.each(WIRES)("a streamed answer with tool calls looks the same over %s", async (_wire, cli) => {
  const screen = await compared(cli, async (project) => finished(start(project, "tools")), ["figures"]);
  expect(screen).toContain("tool-ran");
  expect(screen).toContain("word39");
});

test.concurrent.each(WIRES)("the card of changed files looks the same over %s", async (_wire, cli) => {
  const screen = await compared(cli, async (project) => finished(start(project, "files")), ["figures"]);
  expect(screen).toContain("● note.txt new +1 · / undo takes it back");
});

test.concurrent.each(WIRES)("steering and a follow-up look the same over %s", async (_wire, cli) => {
  const screen = await compared(
    cli,
    async (project) => {
      const run = start(project, "step");
      await run.shows("Running");
      await openLine(run, "after\t");
      await run.shows("› after · queued");
      await openLine(run, "now\r", 2);
      await run.shows("› now · queued");
      await release(project);
      return finished(run);
    },
    [],
  );
  expect(screen).toMatch(/› now\n[\s\S]*› after\n/);
});

test.concurrent.each(WIRES)("an abort with a queued message looks the same over %s", async (_wire, cli) => {
  const screen = await compared(
    cli,
    async (project) => {
      const run = start(project, "held");
      await run.shows("Thinking");
      await openLine(run, "later\t");
      await run.shows("› later · queued");
      run.type(CTRL_C);
      return finished(run, 130);
    },
    ["abort"],
  );
  expect(screen).toContain("Not sent: later");
  expect(screen).toContain("Interrupted");
});

test.concurrent.each(WIRES)("a failed run looks the same over %s", async (_wire, cli) => {
  const screen = await compared(cli, async (project) => finished(start(project, "fail"), 1), []);
  expect(screen).toContain("Run failed (model_error): the model is gone");
});

test.concurrent.each(WIRES)("a changed thinking level reaches the next request over %s", async (_wire, cli) => {
  const screen = await compared(
    cli,
    async (project) => {
      const run = start(project, "efforts");
      await run.shows("Running");
      run.type(CTRL_T);
      await run.shows("· thinking");
      const settings = Bun.file(join(project.home, "settings.json"));
      while (!(await settings.text()).includes('"thinking"')) await Bun.sleep(20);
      await release(project);
      return finished(run);
    },
    ["setThinking"],
  );
  expect(screen).toMatch(/reasoning (?!unsent)\w+/);
});

test.concurrent.each(WIRES)("a resumed run with a queued message looks the same over %s", async (_wire, cli) => {
  const screen = await compared(
    cli,
    async (project) => {
      const killed = start(project, "held");
      await killed.shows("Thinking");
      await openLine(killed, "kept\t");
      await killed.shows("› kept · queued");
      await killed.killWithItsHost();
      await release(project);
      return finished(start(project, "held", ["next"]));
    },
    ["queued", "resume", "waitUntilIdle", "runFailure"],
  );
  expect(screen).toContain("Resuming the unfinished run");
  expect(screen).toContain("› kept");
});

test.concurrent.each(WIRES)("the printed conversation and the todo note look the same over %s", async (_wire, cli) => {
  const screen = await compared(
    cli,
    async (project) => {
      await project.run("heard", ["todos", "add", "fix the parser"]);
      const run = start(project, "heard", ["-i", "go"]);
      await run.shows("Ask anything");
      run.type("/g\r");
      await run.shows("Ask anything", 2);
      run.type("/g\r");
      await run.shows("Ask anything", 3);
      run.type("\x04");
      return finished(run);
    },
    [],
  );
  expect(screen).toContain("openfixtheparser(user)");
});
