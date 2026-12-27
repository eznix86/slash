import { expect, test } from "bun:test";
import { readAction } from "~/commands/command-line/command-line.ts";
import { slashCommandIn } from "~/commands/command-line/words.ts";

const action = (line: string) => readAction(line.split(" "), { readPiped: async () => "", stdinIsTerminal: true });

test("undo is a word only when the rest fits it", async () => {
  expect(await action("undo")).toEqual({
    kind: "undo",
    place: "folder",
    direction: "undo",
    isConfirmed: false,
    past: 0,
  });
  expect(await action("g undo --yes")).toEqual({
    kind: "undo",
    place: "global",
    direction: "undo",
    isConfirmed: true,
    past: 0,
  });
  expect(await action("undo back --yes")).toMatchObject({
    kind: "undo",
    direction: "back",
    isConfirmed: true,
    past: 0,
  });
  expect(await action("undo the last change")).toMatchObject({
    kind: "prompt",
    prompt: "undo the last change",
  });
  expect(await action("new undo")).toMatchObject({ kind: "prompt", prompt: "undo" });
  expect(slashCommandIn("/undo")).toBe("undo");
});

test("--older names a run further back, and only for undo", async () => {
  expect(await action("undo --older")).toMatchObject({ kind: "undo", isConfirmed: false, past: 1 });
  expect(await action("undo --yes --older --older")).toMatchObject({ kind: "undo", isConfirmed: true, past: 2 });
  expect(await action("undo back --yes --older")).toMatchObject({ kind: "prompt" });
});
