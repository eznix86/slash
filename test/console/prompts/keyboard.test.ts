import { expect, test } from "bun:test";
import { createKeyboard, type KeyboardView } from "~/console/prompts/keyboard.ts";

test("a press that the prompt ignores still reaches a page that captures the keys", () => {
  const view = { pressed: () => {}, isSpent: () => true } as unknown as KeyboardView;
  const keyboard = createKeyboard(() => {}, view);
  const received: string[] = [];
  using _page = keyboard.capture((keys) => {
    received.push(...keys.map((key) => key.name));
    return [];
  });
  keyboard.read(new TextEncoder().encode("\x03"));
  expect(received).toEqual(["cancel"]);
});
