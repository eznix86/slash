import { expect, test } from "bun:test";
import { join } from "node:path";

const script = join(import.meta.dir, "..", "support", "asked-keys.ts");
const ATTRIBUTES = "\x1b[?62;22c";

function asking(...args: string[]) {
  let screen = "";
  const child = Bun.spawn([process.execPath, script, ...args], {
    env: { ...process.env },
    terminal: { cols: 80, rows: 20, data: (_, chunk) => void (screen += new TextDecoder().decode(chunk)) },
  });
  return {
    child,
    type: (keys: string) => child.terminal!.write(keys),
    screen: () => screen,
    said: () => [...screen.matchAll(/\[([a-z0-9 ]+)\]/g)].map((found) => found[1]),
    async shows(text: string) {
      while (!screen.includes(text)) {
        if (child.exitCode !== null) throw new Error(`Exited before ${JSON.stringify(text)}: ${screen}`);
        await Bun.sleep(5);
      }
    },
  };
}

const waited = (screen: string) => /\[waited (\d+) of (\d+)\]/.exec(screen)!.slice(1).map(Number);

test("on a silent terminal, the exit waits only for the rest of one limit", async () => {
  const run = asking("0", "exit");
  await run.child.exited;
  const [atExit, sinceTheQuestion] = waited(run.screen());

  expect(sinceTheQuestion).toBeGreaterThanOrEqual(490);
  expect(sinceTheQuestion).toBeLessThan(700);
  expect(atExit).toBeLessThan(400);
});

test("long after the question, the exit does not wait", async () => {
  const run = asking("600", "exit");
  await run.child.exited;

  expect(waited(run.screen())[0]).toBeLessThan(50);
});

test.each(["a", "b"])("on a silent terminal, esc and then %s are two keys", async (letter) => {
  const run = asking();
  await run.shows("[ready]");
  run.type("\x1b");
  await Bun.sleep(150);
  run.type(letter);
  await run.shows(`[${letter}]`);

  expect(run.said()).toEqual(["ready", "escape", letter]);
  run.child.kill("SIGKILL");
});

test("ctrl+c waits for the reply, so it does not land in the shell", async () => {
  const run = asking();
  await run.shows("\x1b[c");
  await Bun.sleep(50);
  run.type("\x03");
  await Bun.sleep(100);
  expect(run.child.exitCode).toBeNull();
  run.type(ATTRIBUTES);
  await run.child.exited;

  expect(run.child.signalCode).toBe("SIGINT");
  expect(run.screen()).not.toContain("62;22");
});

test("ctrl+c on a silent terminal ends the program after the limit", async () => {
  const run = asking();
  await run.shows("\x1b[c");
  run.type("\x03");
  await run.child.exited;

  expect(run.child.signalCode).toBe("SIGINT");
});

test("ctrl+z waits for the reply before the program stops", async () => {
  const run = asking();
  await run.shows("\x1b[c");
  await Bun.sleep(50);
  run.type("\x1a");
  await Bun.sleep(100);
  expect(run.said()).not.toContain("suspend");
  run.type(ATTRIBUTES);
  await run.shows("[suspend]");

  expect(run.screen()).not.toContain("62;22");
  run.child.kill("SIGKILL");
});

test.each(["\x1b]11;rgb:ff", "\x1b[?62;"])(
  "ctrl+c inside the partial reply %j is still a key",
  async (partial) => {
    const run = asking();
    await run.shows("[ready]");
    run.type(partial);
    run.type("\x03");
    await run.shows("[cancel]");

    expect(run.said()).toEqual(["ready", "cancel"]);
    run.child.kill("SIGKILL");
  },
  2000,
);
