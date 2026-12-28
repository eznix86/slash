import { expect, test } from "bun:test";
import { osascriptCommand, notifySendCommand, openCommand } from "~/support/alert.ts";

const alert = { title: "title", line: "line" };

test("a test run never reaches the notifier of the computer, also from a child process", () => {
  for (const [program] of [osascriptCommand(alert), notifySendCommand(alert), openCommand("Slash.app", alert)]) {
    const found = Bun.spawnSync(["sh", "-c", `command -v ${program}`], { env: { ...process.env } });
    expect(found.stdout.toString()).toContain("/test/support/quiet-bin/");
  }
});
