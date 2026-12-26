import { expect, test } from "bun:test";
import { readCall } from "~/agent/conversation-calls.ts";

const ran = { id: "1", command: "ls", output: "", milliseconds: 1, end: { kind: "exited", code: 0 } };
const submitting = (message: object) => readCall({ name: "submit", args: [{ text: "x", ...message }] });

test("a record without the command that ran is not read", () => {
  expect(submitting({ delivery: "record" })).toBeUndefined();
});

test("a record with its command, and a prompt without one, are read", () => {
  expect(submitting({ delivery: "record", ran })).toBeDefined();
  expect(submitting({ delivery: "prompt" })).toBeDefined();
});
