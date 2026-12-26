import { expect, test } from "bun:test";
import { todoPrompt } from "~/console/prompts/todo-prompt.ts";
import type { Palette } from "~/console/rendering/palette.ts";

const plain = new Proxy({} as Palette, { get: () => (text: string) => text });

test("a problem is shown on one line, without control characters", () => {
  const source = {
    title: "Todos",
    items: () => [],
    problem: () => "bad \u001b]0;x\u0007file\r\nat line 2",
    change() {},
  };
  const lines = todoPrompt(source, plain, () => 30).lines(60);

  expect(lines).toContain("bad file");
  expect(lines.join("")).not.toContain("at line 2");
});
