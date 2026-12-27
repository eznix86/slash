import { expect, test } from "bun:test";
import { typedLine } from "~/commands/command-line/words.ts";

test("a line that starts with ! is a shell line, even when nothing follows", () => {
  expect(typedLine("!ls -la")).toEqual({ kind: "shell", line: "ls -la" });
  expect(typedLine("!/compact")).toEqual({ kind: "shell", line: "/compact" });
  expect(typedLine("!")).toEqual({ kind: "shell", line: "" });
});

test("/b with words is a background prompt, and /b alone is the command that lists the runs", () => {
  expect(typedLine("/b fix the login")).toEqual({ kind: "background", prompt: "fix the login" });
  expect(typedLine("/b")).toEqual({ kind: "command", command: "b" });
});

test("/compact takes the words after it as instructions", () => {
  expect(typedLine("/compact")).toEqual({ kind: "compact", instructions: undefined });
  expect(typedLine("/compact keep the names")).toEqual({ kind: "compact", instructions: "keep the names" });
});

test("/settings with a name is a setting line, and alone or with an unknown name it is not", () => {
  expect(typedLine("/settings chat on")).toEqual({ kind: "setting", setting: { name: "chat", value: "on" } });
  expect(typedLine("/settings chat")).toEqual({ kind: "setting", setting: { name: "chat" } });
  expect(typedLine("/settings")).toEqual({ kind: "command", command: "settings" });
  expect(typedLine("/settings nothing on")).toEqual({ kind: "prompt", prompt: "/settings nothing on" });
});

test("a known slash word alone is a command in any letter case and by its short spelling", () => {
  expect(typedLine("/History")).toEqual({ kind: "command", command: "history" });
  expect(typedLine("/s")).toEqual({ kind: "command", command: "sessions" });
});

test("an unknown slash word, a word that is not for the chat and plain text go to the agent", () => {
  for (const text of ["/word", "/providers", "/models are slow", "/etc/hosts", "compact"]) {
    expect(typedLine(text)).toEqual({ kind: "prompt", prompt: text });
  }
});
