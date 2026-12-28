import { expect, test } from "bun:test";
import { join } from "node:path";
import { emulateScreen } from "~test/support/screen.ts";

const script = join(import.meta.dir, "..", "..", "support", "prompt-cli.ts");

function open(env: Record<string, string>, { rows = 20 } = {}) {
  let raw = "";
  const decoder = new TextDecoder();
  const child = Bun.spawn([process.execPath, script], {
    env: { ...process.env, ...env },
    terminal: { cols: 60, rows, data: (_, chunk) => void (raw += decoder.decode(chunk, { stream: true })) },
  });
  async function until(expected: string) {
    while (!Bun.stripANSI(raw).includes(expected)) {
      if (child.exitCode !== null) throw new Error(`Exited before "${expected}": ${Bun.stripANSI(raw)}`);
      await Bun.sleep(10);
    }
  }
  async function send(...chunks: string[]) {
    for (const chunk of chunks) {
      child.terminal!.write(chunk);
      await Bun.sleep(20);
    }
  }
  async function screen() {
    await child.exited;
    await Bun.sleep(50);
    const emulator = emulateScreen({ columns: 60, rows: 20 });
    emulator.write(raw.replaceAll("\r\n", "\n"));
    return emulator.text();
  }
  return { child, until, send, screen, raw: () => raw };
}

function terminalIsRestored(raw: string) {
  expect(raw.lastIndexOf("\x1b[?2004l")).toBeGreaterThan(raw.lastIndexOf("\x1b[?2004h"));
  expect(raw.lastIndexOf("\x1b[?25h")).toBeGreaterThan(raw.lastIndexOf("\x1b[?25l"));
}

test("a list answers with the row chosen by filter and arrows, and disappears", async () => {
  const run = open({ ASK: "list" });
  await run.until("› one");
  await run.send("t", "\x1b", "[B", "\r");
  expect(await run.screen()).toBe('got "three"\nraw false');
  terminalIsRestored(run.raw());
});

test("a long paste arrives whole, its line breaks do not submit, and nothing is left on screen", async () => {
  const run = open({ ASK: "text" });
  const url = `https://example.com/?code=${"x".repeat(3000)}`;
  await run.until("› ");
  await run.send(`\x1b[200~${url}\r\n\x1b[201~`, "Y", "\r");
  await run.until("raw false");
  expect(run.raw()).toContain(`got ${JSON.stringify(`${url}Y`)}`);
});

test("a secret never reaches the screen", async () => {
  const run = open({ ASK: "secret" });
  await run.until("› ");
  await run.send("sk-first", "\x17", "\r", "sk-", "secret", "\r");
  expect(await run.screen()).toBe(`got ${Bun.hash("sk-secret")}\nraw false`);
  expect(run.raw()).not.toContain("sk-");
  expect(run.raw()).not.toContain("secret");
});

test.each([
  ["Ctrl+C", "\x03"],
  ["Esc", "\x1b"],
])("%s cancels and restores the terminal", async (_, key) => {
  const run = open({ ASK: "text" });
  await run.until("› ");
  await run.send(key);
  expect(await run.screen()).toBe("cancelled\nraw false");
  terminalIsRestored(run.raw());
});

test("an abort signal closes the open prompt", async () => {
  const run = open({ ASK: "text", ABORT_AFTER: "300" });
  expect(await run.screen()).toBe("cancelled the callback won\nraw false");
  terminalIsRestored(run.raw());
});

test("SIGTERM restores the terminal", async () => {
  const run = open({ ASK: "text" });
  await run.until("› ");
  run.child.kill("SIGTERM");
  await run.child.exited;
  await Bun.sleep(50);
  expect(run.child.signalCode).toBe("SIGTERM");
  terminalIsRestored(run.raw());
});

test("a resize redraws the list at the new width", async () => {
  const run = open({ ASK: "list" });
  await run.until("› one");
  const before = run.raw().length;
  run.child.terminal!.resize(20, 20);
  while (!run.raw().slice(before).includes("Pick")) await Bun.sleep(10);
  await run.send("\r");
  await run.until('got "one"');
});

test("an abort signal closes an open list", async () => {
  const run = open({ ASK: "list", ABORT_AFTER: "300" });
  expect(await run.screen()).toBe("cancelled the callback won\nraw false");
  terminalIsRestored(run.raw());
});

test("in a short window a list keeps its title and help on screen", async () => {
  const run = open({ ASK: "list", OPTIONS: "30" }, { rows: 8 });
  await run.until("esc cancel");
  const visible = emulateScreen({ columns: 60, rows: 8 });
  visible.write(run.raw().replaceAll("\r\n", "\n"));
  expect(visible.text()).toBe(
    "Pick\n› one\n  two\n  three\n  row 3\n  row 4\n  … 25 more\n↑↓ select · type to filter · enter confirm · esc cancel",
  );
  await run.send("\r");
  await run.until('got "one"');
});

test("with stdout piped, a list still redraws when the window is resized", async () => {
  let raw = "";
  const child = Bun.spawn(["sh", "-c", 'exec "$0" "$1" >/dev/null', process.execPath, script], {
    env: { ...process.env, ASK: "list" },
    terminal: { cols: 60, rows: 20, data: (_, chunk) => void (raw += new TextDecoder().decode(chunk)) },
  });
  while (!Bun.stripANSI(raw).includes("esc cancel")) await Bun.sleep(10);
  const before = raw.length;
  child.terminal!.resize(20, 20);
  const deadline = Date.now() + 2000;
  while (!raw.slice(before).includes("Pick") && Date.now() < deadline) await Bun.sleep(10);
  expect(raw.slice(before)).toContain("Pick");
  child.terminal!.write("\r");
  await child.exited;
});
