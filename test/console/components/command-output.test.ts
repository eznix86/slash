import { expect, test } from "bun:test";
import { outputLines } from "~/console/components/command-output.ts";

const texts = (text: string, droppedLines = 0) => outputLines({ text, droppedLines }).map((line) => line.text);

test("a progress line keeps its last state", () => {
  expect(texts("10%\r50%\r100%\ndone\r\n")).toEqual(["100%", "done"]);
});

test("empty output shows nothing", () => {
  expect(texts("")).toEqual([]);
  expect(texts("\n")).toEqual([]);
});

test("lines the tool already dropped are counted before what is left", () => {
  const rows = texts(Array.from({ length: 150 }, (_, index) => `${index}`).join("\n"), 1000);
  expect(rows).toHaveLength(101);
  expect(rows.slice(0, 2)).toEqual(["… 1050 lines more", "50"]);
});
