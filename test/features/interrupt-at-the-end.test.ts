import { expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { finished, openLine, release, start } from "~test/support/steering-run.ts";

setDefaultTimeout(20_000);

test("ctrl+c read as the answer ends does not kill what comes after it", async () => {
  let raw = "";
  const child = Bun.spawn([process.execPath, join(import.meta.dir, "..", "support", "interrupt-race-cli.ts")], {
    terminal: { cols: 80, rows: 30, data: (_, chunk) => void (raw += new TextDecoder().decode(chunk)) },
  });
  while (!raw.includes("ready") && child.exitCode === null) await Bun.sleep(10);
  child.terminal!.write("\x03");
  expect(await child.exited).toBe(0);
  await Bun.sleep(50);
  expect(raw).toContain("survived");
});

test("ctrl+c on a line still open after the answer closes it and the run ends normally", async () => {
  const run = start("held");
  await run.shows("Thinking");
  await openLine(run, "one more");
  await release();
  await run.shows("small has seen 1: go");
  await Bun.sleep(300);
  run.type("\x03");
  const screen = await finished(run);
  expect(screen).toContain("% CPU");
  expect(screen).not.toContain("one more");
  expect(screen).not.toContain("Interrupted");
});
