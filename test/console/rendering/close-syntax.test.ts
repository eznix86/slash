import { expect, test } from "bun:test";
import { closeOpenSyntax } from "~/console/rendering/close-syntax.ts";

test.each([
  ["a **bold", "a **bold**"],
  ["a **bold*", "a **bold**"],
  ["a **", "a"],
  ["an *open ", "an *open*"],
  ["some `code", "some `code`"],
  ["a fence follows\n\n```ts\nrun(**", "a fence follows\n\n```ts\nrun(**\n```"],
  ["```ts\nrun();\n``", "```ts\nrun();\n```"],
  ["```ts\nrun();\n```", "```ts\nrun();\n```"],
  ["```\na\n\nx = 2 ** 3\n```", "```\na\n\nx = 2 ** 3\n```"],
  ["see [the docs](https://exa", "see the docs"],
  ["see [the do", "see the do"],
  ["Title\n--", "Title"],
  ["3 * 4 is 12", "3 * 4 is 12"],
  ["snake_case and a\\*star", "snake_case and a\\*star"],
  ["done **here**", "done **here**"],
])("%j is shown as %j", (partial, shown) => {
  expect(closeOpenSyntax(partial)).toBe(shown);
});
