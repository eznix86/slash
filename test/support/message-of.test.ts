import { expect, test } from "bun:test";
import { messageOf } from "~/support/message-of.ts";

test("a failure keeps its own words when the closing after it fails too", async () => {
  async function save() {
    await using closing = new AsyncDisposableStack();
    closing.defer(() => Promise.reject(new Error("the harness is stuck")));
    closing.defer(() => Promise.reject(new Error("the undo store is stuck")));
    throw new Error("the disk is full");
  }

  const failure = await save().catch((error: unknown) => error);

  expect(messageOf(failure)).toBe("the disk is full");
});
