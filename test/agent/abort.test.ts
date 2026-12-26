import { expect, test } from "bun:test";
import { abortOnCtrlC, Departed } from "~/support/interrupt.ts";

test("an abort that fails because the run has left does not bury why it left", async () => {
  async function leaveAfterCtrlC() {
    await using interrupt = abortOnCtrlC(async () => {
      throw new Departed("Task 1 started");
    });
    process.emit("SIGINT");
    await interrupt.throwIfRequested();
  }
  const error = await leaveAfterCtrlC().catch((thrown: unknown) => thrown);
  expect(error).toBeInstanceOf(Departed);
});
