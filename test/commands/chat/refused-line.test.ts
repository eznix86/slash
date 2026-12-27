import { expect, test } from "bun:test";
import { refusedLine } from "~/commands/chat/refused-line.ts";

test.each([
  ["/modles", "/models"],
  ["/ sesions", "/sessions"],
  ["/mem", "/memory"],
  ["/compare", "/compact"],
])("%s is taken for a mistyped %s, and can be sent anyway", (line, meant) => {
  expect(refusedLine(line)).toEqual({
    text: `No command /${line.replace(/^\/ ?/, "")}. Did you mean ${meant}? Enter again sends it as it is.`,
    sendsAgain: true,
  });
});

test.each([
  ["/providers", "providers"],
  ["/ providers", "providers"],
  ["/p", "providers"],
])("%s is a command that a chat does not have", (line, name) => {
  expect(refusedLine(line)).toEqual({
    text: `Leave the chat with /exit, then run / ${name}.`,
    sendsAgain: false,
  });
});

test.each([
  ["/ tasks stop 1", "tasks"],
  ["/task read 12", "tasks"],
  ["/ cron remove 0a1b2c", "cron"],
])("%s is a script form of /%s", (line, name) => {
  expect(refusedLine(line)).toEqual({ text: `Type /${name} alone in a chat.`, sendsAgain: false });
});

test.each([
  "/foo",
  "/usr",
  "/models",
  "/se",
  "/tools",
  "/hello",
  "/edit",
  "/exti",
  "/qui",
  "/modles now",
  "/usr/bin what is this",
  "/tasks stop 1 and then 2",
  "/tasks explain 1",
  "/cron remove duplicates",
  "modles",
])("%s goes to the model", (line) => {
  expect(refusedLine(line)).toBeUndefined();
});
