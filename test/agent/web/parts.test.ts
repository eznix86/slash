import { expect, test } from "bun:test";
import { PART_BYTES, PART_LINES, partOf } from "~/agent/web/parts.ts";

function all(text: string) {
  const parts: string[] = [];
  for (let start: number | undefined = 0; start !== undefined;) {
    const part = partOf(text, start);
    parts.push(part.text);
    start = part.next;
  }
  return parts;
}

test("a short text is one part", () => {
  expect(partOf("short", 0)).toEqual({ text: "short" });
});

test.each([
  ["long lines", "word ".repeat(400).concat("\n").repeat(40)],
  ["many lines", "x\n".repeat(5000)],
  ["one line of wide characters", "漢😀".repeat(20_000)],
])("the parts of %s are limited and give the whole text back", (_, text) => {
  const parts = all(text);

  expect(parts.length).toBeGreaterThan(1);
  expect(parts.join("")).toBe(text);
  for (const part of parts) {
    expect(Buffer.byteLength(part)).toBeLessThanOrEqual(PART_BYTES);
    expect(part.split("\n").length).toBeLessThanOrEqual(PART_LINES + 1);
    expect(part.isWellFormed()).toBe(true);
  }
});

test("a start after the end is an error", () => {
  expect(() => partOf("abc", 9)).toThrow("The page has only 3 characters");
});
