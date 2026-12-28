import { afterEach, beforeEach, expect, test } from "bun:test";
import { join } from "node:path";
import { createProject } from "~test/support/project.ts";
import { ATTRIBUTES, background, startInTerminal } from "~test/support/terminal.ts";

const LIGHT_SELECTED = "\x1b[1;38;5;235m";
const DARK_SELECTED = "\x1b[1;38;5;255m";
const ASKS = "]11;?";
const SIZE = { columns: 120, rows: 40 };
const fauxCli = join(import.meta.dir, "..", "support", "faux-cli.ts");

let project: Awaited<ReturnType<typeof createProject>>;

beforeEach(async () => void (project = await createProject()));
afterEach(() => project.remove());

type Reply = Parameters<typeof startInTerminal>[4];

const settings = (reply?: Reply, env: Record<string, string> = {}) =>
  startInTerminal(project, ["settings"], { COLORFGBG: "", ...env }, SIZE, reply);

async function listed(run: ReturnType<typeof settings>) {
  await run.shows("Chat by default");
  await Bun.sleep(50);
  return run;
}

async function closed(run: ReturnType<typeof settings>) {
  run.type("\x1b");
  await run.child.exited;
}

const chat = (reply: Reply) => startInTerminal(project, ["-i"], { COLORFGBG: "" }, SIZE, reply);

async function sent(run: ReturnType<typeof chat>, text: string) {
  run.type("\r");
  await run.shows(`has seen 1: ${text}`);
  run.child.kill("SIGKILL");
  await run.child.exited;
}

const sendsInPieces = (pieces: string[], gap: number) => async (type: (keys: string) => void) => {
  for (const piece of pieces) {
    await Bun.sleep(gap);
    type(piece);
  }
};

test.each([
  ["light", background("ffff"), "15;0", LIGHT_SELECTED],
  ["dark", background("0000"), "0;15", DARK_SELECTED],
])("a %s background in the answer wins over COLORFGBG", async (_name, answer, colors, selected) => {
  const run = await listed(settings((type) => type(answer + ATTRIBUTES), { COLORFGBG: colors }));

  expect(run.raw()).toContain(selected);
  await closed(run);
});

test("a terminal that does not know the question is read from COLORFGBG", async () => {
  const run = await listed(settings(undefined, { COLORFGBG: "0;15" }));

  expect(run.raw()).toContain(LIGHT_SELECTED);
  await closed(run);
});

test("a terminal that answers nothing gets the dark colors, and the screen still opens", async () => {
  const run = await listed(settings(() => {}));

  expect(run.raw()).toContain(DARK_SELECTED);
  await closed(run);
});

test.each([
  ["late", [background("ffff") + ATTRIBUTES], 400],
  ["in pieces", ["\x1b]1", "1;rgb:ffff/ff", "ff/ffff\x1b", "\\\x1b[?6", "2;22c"], 60],
  ["split after the escape byte", [background("ffff"), "\x1b", ATTRIBUTES.slice(1)], 100],
])("an answer that comes %s is not shown and not typed", async (_name, pieces, gap) => {
  const answered = Promise.withResolvers<void>();
  const run = chat(async (type) => {
    await sendsInPieces(pieces, gap)(type);
    answered.resolve();
  });
  await answered.promise;
  await Bun.sleep(200);
  run.type("notif");
  await run.shows("notif");
  await sent(run, "notif");

  expect(run.screen()).not.toContain("rgb:");
  expect(run.screen()).not.toContain("62;22");
});

test("an answer that comes after the device attributes, at the prompt, is not shown and not typed", async () => {
  let type = (_keys: string) => {};
  const run = chat((given) => (type = given)(ATTRIBUTES));
  await run.shows("Ask anything");
  type(background("ffff"));
  run.type("notif");
  await run.shows("notif");
  await sent(run, "notif");

  expect(run.screen()).not.toContain("rgb:");
});

test("keys typed while the terminal is asked are kept in order", async () => {
  const run = chat(async (type) => {
    type("no");
    await Bun.sleep(40);
    type(background("ffff"));
    type("ti");
    await Bun.sleep(40);
    type(`${ATTRIBUTES}f`);
  });
  await run.shows("notif");
  await sent(run, "notif");

  expect(run.raw().split(ASKS)).toHaveLength(2);
});

test("a run on a terminal that answers nothing still ends", async () => {
  const run = startInTerminal(project, ["hello"], {}, SIZE, () => {});
  await run.child.exited;

  expect(run.child.exitCode).toBe(0);
  expect(run.screen()).toContain("has seen 1: hello");
});

test("an answer after 400 ms repaints the open list with the light colors", async () => {
  const late = Promise.withResolvers<(keys: string) => void>();
  const run = settings(late.resolve);
  const type = await late.promise;
  await run.shows("Chat by default");
  await Bun.sleep(400);
  expect(run.raw()).toContain(DARK_SELECTED);
  expect(run.raw()).not.toContain(LIGHT_SELECTED);
  type(background("ffff") + ATTRIBUTES);

  await run.writes(LIGHT_SELECTED, 0);
  await closed(run);
});

test("a prompt asks the terminal", async () => {
  const run = startInTerminal(project, ["hello"]);
  await run.child.exited;

  expect(run.raw()).toContain(ASKS);
});

test.each([[["settings", "chat"]], [["todos", "add", "tea"]], [["history"]], [["usage"]], [["help"]]])(
  "%p only prints: no question, and typed text stays for the shell",
  async (args) => {
    const shell = await createProject({
      command: ["bash", "-c", `"$0" "$@"; read -t 5 line; echo "kept $line"`, process.execPath, fauxCli],
    });
    const run = startInTerminal(shell, args, { COLORFGBG: "0;15" });
    run.type("ahead\r");
    await run.child.exited;

    expect(run.raw()).not.toContain(ASKS);
    expect(run.screen()).toContain("kept ahead");
    await shell.remove();
  },
);

test.each([
  ["with TERM=dumb", { TERM: "dumb" }],
  ["with NO_COLOR", { NO_COLOR: "1" }],
])("the terminal is not asked %s", async (_name, env) => {
  const run = startInTerminal(project, ["hello"], env);
  await run.child.exited;

  expect(run.screen()).toContain("has seen 1: hello");
  expect(run.raw()).not.toContain(ASKS);
});

test.each([
  ["when the output is piped", `"$0" "$@" | cat`],
  ["in the background", `set -m; "$0" "$@" & wait`],
])("the terminal is not asked %s", async (_name, script) => {
  const piped = await createProject({ command: ["bash", "-c", script, process.execPath, fauxCli] });
  const run = startInTerminal(piped, ["hello"]);
  await run.child.exited;

  expect(run.screen()).toContain("has seen 1: hello");
  expect(run.raw()).not.toContain(ASKS);
  await piped.remove();
});
