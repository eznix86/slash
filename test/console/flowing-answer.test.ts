import { expect, test } from "bun:test";
import { join } from "node:path";

const script = join(import.meta.dir, "..", "support", "flow-cli.ts");

function start(env: Record<string, string> = {}) {
  let raw = "";
  const decoder = new TextDecoder();
  const child = Bun.spawn([process.execPath, script], {
    env: { ...process.env, ...env },
    terminal: { cols: 80, rows: 30, data: (_, chunk) => void (raw += decoder.decode(chunk, { stream: true })) },
  });
  async function shows(expected: string) {
    while (!Bun.stripANSI(raw).includes(expected) && child.exitCode === null) await Bun.sleep(5);
    expect(Bun.stripANSI(raw)).toContain(expected);
  }
  return { child, shows, raw: () => raw };
}

test("Ctrl+C while a finished answer still flows out ends the wait", async () => {
  const run = start();
  await run.shows("sentence");
  run.child.terminal!.write("\x03");
  await run.shows("interrupted");
  await run.child.exited;
  expect(Number(/flowed in (\d+)/.exec(run.raw())![1])).toBeLessThan(600);
});

test("a second Ctrl+C ends the process with the cursor shown again", async () => {
  const run = start({ THEN: "hang" });
  await run.shows("sentence");
  run.child.terminal!.write("\x03");
  await run.shows("flowed in");
  run.child.terminal!.write("\x03");
  await run.child.exited;
  await Bun.sleep(50);
  expect(run.child.signalCode).toBe("SIGINT");
  expect(run.raw().lastIndexOf("\x1b[?25h")).toBeGreaterThan(run.raw().lastIndexOf("\x1b[?25l"));
});

test("a second Ctrl+C ends the process while the answer still flows out", async () => {
  const run = start({ THEN: "hang", FIRST: "interrupt" });
  await run.shows("number 10");
  run.child.terminal!.write("\x03");
  await run.child.exited;
  expect(run.child.signalCode).toBe("SIGINT");
  expect(run.raw()).not.toContain("flowed in");
});
