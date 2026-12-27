import { expect, test } from "bun:test";
import { cut } from "~/console/rendering/cut.ts";

test("a very long text is cut to the room without a delay", () => {
  const long = "a".repeat(100_000);
  const start = performance.now();

  const shown = cut(long, 50_000);

  expect(performance.now() - start).toBeLessThan(3000);
  expect(shown).toBe(`${"a".repeat(49_999)}…`);
});

test("a cut text is not wider than the room when half a character stands in it", () => {
  const shown = cut("\u{1f1eb}\ud83d\ufe0f漢", 2);

  expect(Bun.stringWidth(shown)).toBeLessThanOrEqual(2);
});
