import { expect, test } from "bun:test";
import { memoryPrompt } from "~/console/prompts/memory-prompt.ts";
import type { Palette } from "~/console/rendering/palette.ts";

const plain = new Proxy({} as Palette, { get: () => (text: string) => text });
const note = (text: string, from: number) => ({ text, from, to: from + 1 });

test("the arrows pass a note that is there twice", () => {
  const notes = [note("one", 0), note("one", 1), note("two", 2)];
  const source = { title: "Memory", notes: () => notes, problem: () => undefined, change: () => {} };
  const prompt = memoryPrompt(source, plain, () => 30);
  const list = () => prompt.lines(60).slice(1, 4);

  prompt.press({ name: "down" });
  expect(list()).toEqual(["  one", "› one", "  two"]);
  prompt.press({ name: "down" });
  expect(list()).toEqual(["  one", "  one", "› two"]);
});
