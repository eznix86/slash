import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSession, type Session } from "~/agent/terminals/session.ts";
import { isAlive, until } from "~test/support/background.ts";

setDefaultTimeout(20_000);

const before = { ...process.env };
let folder: string;
let opened: Session[];
let typedByUser: number;

beforeAll(() => void Object.assign(process.env, { SHELL: "/bin/sh" }));
afterAll(() => {
  for (const name of ["SHELL", "HOME"]) {
    if (before[name] === undefined) delete process.env[name];
    else process.env[name] = before[name];
  }
});
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "terminal-"));
  process.env.HOME = folder;
  opened = [];
  typedByUser = 0;
});
afterEach(async () => {
  await Promise.all(opened.map((session) => session.end()));
  await rm(folder, { recursive: true, force: true });
});

function open(line?: string, size = { columns: 80, rows: 24 }) {
  const session = createSession({
    name: "t1",
    line,
    cwd: folder,
    size,
    ended: () => {},
    userTyped: () => typedByUser++,
  });
  opened.push(session);
  const screen = () => session.screen.lines().join("\n");
  const appears = async (text: string, seen = 0) => {
    const settled = await session.settle({ until: text, seen, milliseconds: 8000 });
    if (settled === "missing" || !screen().includes(text)) throw new Error(`No "${text}" in:\n${screen()}`);
  };
  const enter = (line: string) => session.press([line], ["enter"]);
  return { session, screen, appears, enter };
}

const ended = async ({ session }: { session: Session }) =>
  until(() => {
    const state = session.state();
    return state.kind === "ended" ? state.exit : undefined;
  });

test("a REPL answers line by line and gives its exit code", async () => {
  const python = open("python3 -q");
  await python.appears(">>>");
  await python.enter("print(6 * 7)");
  await python.appears("42");
  expect(python.session.hidesTyping()).toBe(false);
  await python.enter("raise SystemExit(3)");
  expect(await ended(python)).toEqual({ code: 3, signal: null });
});

test("a full-screen editor is read as a person sees it", async () => {
  const vi = open("vi -u NONE -i NONE note.txt");
  await vi.appears("~");
  await vi.session.press(["ihello from vi"], ["esc"]);
  await vi.appears("hello from vi");
  expect(vi.screen().split("\n")).toHaveLength(24);
  await vi.enter(":wq");
  expect(await ended(vi)).toMatchObject({ code: 0 });
  expect(readFileSync(join(folder, "note.txt"), "utf8")).toBe("hello from vi\n");
});

test("a pager shows one screen, and what a command scrolled away is kept", async () => {
  const less = open("seq 1 100 > numbers; less numbers", { columns: 40, rows: 10 });
  await less.appears("numbers");
  expect(less.screen()).toContain("1\n2\n3");
  await less.session.press(["G"], []);
  await less.appears("100");
  await less.session.press(["q"], []);
  await ended(less);
  const seq = open("seq 1 100; echo end; cat", { columns: 40, rows: 10 });
  await seq.appears("end");
  expect(seq.session.screen.takeScrolled().lines.slice(0, 2)).toEqual(["1", "2"]);
});

test("a hidden entry is known by its echo off and whole lines, and ctrl+c ends the program", async () => {
  const hidden = open("stty -echo; printf 'word: '; read secret; stty echo; echo got ${#secret}");
  await hidden.appears("word:");
  expect(hidden.session.hidesTyping()).toBe(true);
  await hidden.session.press([], ["ctrl+c"]);
  expect((await ended(hidden)).code).toBe(130);
});

test("a program that only clears the screen at first is given time to draw", async () => {
  const slow = open("printf '\\033[2J'; sleep 1; echo drawn; cat");
  await slow.session.settle({ milliseconds: 8000, after: slow.session.mark() });
  expect(slow.screen()).toBe("drawn");
});

test("a shell without a command takes keys, and an unknown key is refused", async () => {
  const sh = open();
  await sh.enter("echo $((20 + 3))");
  await sh.appears("23");
  await expect(sh.session.press([], ["f13"])).rejects.toThrow("Unknown key: f13");
});

const HOLDS = "trap '' HUP TERM; echo $$ >> pids; sleep 30 & echo $! >> pids; (set -m; sleep 30 & echo $! >> pids)";

const pids = () =>
  until(() => {
    const file = join(folder, "pids");
    const lines = existsSync(file) ? readFileSync(file, "utf8").trim().split("\n") : [];
    return lines.length === 3 ? lines.map(Number) : undefined;
  });

const allGone = (of: number[]) => until(() => (of.some(isAlive) ? undefined : true));

test("closing ends the program and its children, also those that ignore the signals", async () => {
  const holding = open(`${HOLDS}; wait`);
  const all = await pids();
  await holding.session.end();
  await allGone(all);
});

test("what a program leaves behind is ended when it ends", async () => {
  const leaving = open(HOLDS);
  const all = await pids();
  await ended(leaving);
  await allGone(all);
});

test("a killed owner leaves no terminal process behind", async () => {
  const session = join(import.meta.dir, "../../src/agent/terminals/session.ts");
  const code = `const { createSession } = await import(${JSON.stringify(session)});
    createSession({ name: "t1", line: ${JSON.stringify(`${HOLDS}; sleep 30`)}, cwd: ".", size: { columns: 80, rows: 24 },
      ended() {}, userTyped() {} });
    setInterval(() => {}, 1000);`;
  const owner = Bun.spawn([process.execPath, "-e", code], {
    cwd: folder,
    env: { ...process.env, SHELL: "/bin/sh", HOME: folder },
    stdout: "inherit",
    stderr: "inherit",
  });
  const all = await pids();
  owner.kill("SIGKILL");
  await allGone(all);
});

test("a visitor gets the screen, sets the size for the visit, and typing waits for them", async () => {
  const cat = open("echo hello; stty size; read line; stty size; echo you said $line; cat");
  await cat.appears("24 80");
  const first = await cat.session.visit({ kind: "enter", columns: 90, rows: 30 });
  expect(first).toMatchObject({ kind: "entered", name: "t1", output: expect.stringContaining("hello") });
  await expect(cat.session.visit({ kind: "enter", columns: 90, rows: 30 })).rejects.toThrow("Another screen");
  let isFree = false;
  const free = cat.session.free().then(() => void (isFree = true));
  await cat.session.visit({ kind: "type", keys: Buffer.from("hi\r").toString("base64") });
  let seen = "";
  while (!seen.includes("you said hi")) {
    const frame = await cat.session.visit({ kind: "watch" });
    if (frame.kind === "output") seen += frame.output;
  }
  expect(seen).toContain("30 90");
  expect(isFree).toBe(false);
  await cat.session.visit({ kind: "leave" });
  await free;
  expect(cat.session.visits()).toBe(1);
  expect(typedByUser).toBe(1);
  expect(cat.session.screen.size()).toEqual({ columns: 80, rows: 24 });
});

const timed = async <T>(work: Promise<T>) => {
  const from = performance.now();
  const result = await work;
  return { result, took: performance.now() - from };
};

const SECRET_AFTER_A_LINE = "read x; sleep 0.2; stty -echo; printf 'word: '; read y; stty echo; echo len=${#y}; cat";

test("a line that turns the echo off stops the lines after it", async () => {
  const asks = open(SECRET_AFTER_A_LINE);
  const sent = await asks.session.press(["one", "guess"], ["enter"]);
  expect(sent).toMatchObject({ kind: "secret", hasTyped: true });
  expect(asks.screen()).toBe("one\nword:");
});

test.each([
  "Enter PIN: ",
  "[sudo] password for me: ",
  "Token? ",
  "Verification code: ",
  "Passphrase (empty for none): ",
  "Enter OTP: ",
  "API key: ",
  "AWS Secret Access Key [None]: ",
])("a program that reads raw keys after %j is not typed into", async (prompt) => {
  const raw = open(`stty -echo -icanon; printf '%s' '${prompt}'; cat`);
  await raw.appears(prompt.trimEnd());
  expect(await raw.session.press(["1234"], ["enter"])).toMatchObject({ kind: "secret", hasTyped: false });
  expect(await raw.session.press([], ["ctrl+c"])).toMatchObject({ kind: "sent" });
});

test("a question about code is answered", async () => {
  const wizard = open("stty -echo -icanon; printf 'Select a code formatter: '; cat");
  await wizard.appears("formatter:");
  expect(await wizard.session.press(["prettier"], ["enter"])).toMatchObject({ kind: "sent" });
});

test("a line of code that ends like a prompt is entered, because the agent wrote it", async () => {
  const repl = open("printf '>>> '; cat");
  await repl.appears(">>>");
  expect(await repl.session.press(["if code:"], [])).toMatchObject({ kind: "sent" });
  expect(await repl.session.press([], ["enter"])).toMatchObject({ kind: "sent" });
  expect(await repl.session.press(["def read(token):"], ["enter"])).toMatchObject({ kind: "sent" });
});

test("two calls at once type one after the other, and a visitor waits for the writing", async () => {
  const sh = open("cat");
  const typed = Promise.all([
    sh.session.press(["one", "two"], ["enter"]),
    sh.session.press(["three", "four"], ["enter"]),
  ]);
  await sh.session.visit({ kind: "enter", columns: 80, rows: 24 });
  for (const line of ["one", "two", "three", "four"]) expect(sh.screen()).toContain(line);
  await typed;
  await sh.appears("four");
  expect(sh.screen().split("\n")).toEqual(["one", "one", "two", "two", "three", "three", "four", "four"]);
  await sh.session.visit({ kind: "leave" });
});

test("a text to wait for may end in a space", async () => {
  const repl = open("printf '>>> '; cat");
  expect(await repl.session.settle({ until: ">>> ", milliseconds: 3000 })).toBe("appeared");
});

test("a match that left the screen is counted again", async () => {
  const redraws = open("echo ready; read x; printf '\\033[2J\\033[H'; sleep 0.3; echo ready; cat");
  await redraws.appears("ready");
  const seen = redraws.session.occurrences("ready");
  const settling = redraws.session.settle({ until: "ready", seen, milliseconds: 3000 });
  await redraws.enter("");
  expect(await settling).toBe("appeared");
});

test("a match is returned soon, also while a spinner goes on", async () => {
  const spins = open("echo done; while :; do printf '\\r-'; sleep 0.02; done");
  const { result, took } = await timed(spins.session.settle({ until: "done", milliseconds: 8000 }));
  expect(result).toBe("appeared");
  expect(took).toBeLessThan(3000);
});

test("a reply that comes at once is a reply, and no reply is waited for about a second", async () => {
  const echoes = open("echo up; cat");
  await echoes.appears("up");
  const echoed = await echoes.session.press(["x"], []);
  const quick = await timed(echoes.session.settle({ milliseconds: 8000, after: echoed.mark }));
  expect(quick.took).toBeLessThan(900);
  const mute = open("stty -echo -icanon; echo up; cat >/dev/null");
  await mute.appears("up");
  const sent = await mute.session.press(["x"], []);
  const silent = await timed(mute.session.settle({ milliseconds: 8000, after: sent.mark }));
  expect(silent.took).toBeGreaterThan(700);
  expect(silent.took).toBeLessThan(2500);
});

test("a visitor is told when the terminal is closed under them", async () => {
  const cat = open("cat");
  await cat.session.visit({ kind: "enter", columns: 80, rows: 24 });
  const watching = cat.session.visit({ kind: "watch" });
  await cat.session.end();
  let frame = await watching;
  if (frame.kind === "output") frame = await cat.session.visit({ kind: "watch" });
  expect(frame).toEqual({ kind: "closed" });
});

test("a password row on the alternate screen is text of a file, and keys reach the editor", async () => {
  const editor = open("stty -echo -icanon; printf '\\033[?1049hpassword:'; cat");
  await editor.appears("password:");
  expect(await editor.session.press(["j"], [])).toMatchObject({ kind: "sent" });
});

test("the wrapped end of the agent's own line is not a prompt", async () => {
  const repl = open("stty -echo -icanon; printf '>>> '; cat", { columns: 20, rows: 8 });
  await repl.appears(">>>");
  await repl.session.press(["if value and the token:"], []);
  await repl.appears("token:");
  expect(await repl.session.press([], ["enter"])).toMatchObject({ kind: "sent" });
});

test("an enter that is left before its turn comes is dropped", async () => {
  const cat = open("cat");
  const typing = cat.session.press(["one", "two"], ["enter"]);
  const entering = cat.session.visit({ kind: "enter", columns: 90, rows: 30 });
  await cat.session.visit({ kind: "leave" });
  expect(await entering).toEqual({ kind: "left" });
  await typing;
  expect(await cat.session.visit({ kind: "watch" })).toEqual({ kind: "left" });
  expect(cat.session.screen.size()).toEqual({ columns: 80, rows: 24 });
});

test("a call that was checked before a visit is not typed", async () => {
  const cat = open("cat");
  const checked = { touches: cat.session.touches(), as: "shell" as const, movedTo: async () => undefined };
  await cat.session.visit({ kind: "enter", columns: 80, rows: 24 });
  await cat.session.visit({ kind: "leave" });
  const sent = await cat.session.press(["late"], ["enter"], { checked });
  expect(sent).toMatchObject({ kind: "changed", hasTyped: false });
  expect(cat.screen()).toBe("");
});

test.each(["tmux", "screen"])("a password prompt inside %s is not typed into", async (multiplexer) => {
  const inside = open(
    `stty -echo -icanon; printf '\\033[?1049hpassword:'; exec bash -c 'exec -a ${multiplexer} bash -c "read -r line"'`,
  );
  await inside.appears("password:");
  expect(await inside.session.press(["1234"], ["enter"])).toMatchObject({ kind: "secret", hasTyped: false });
});
