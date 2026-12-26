import { expect, test } from "bun:test";
import { clean } from "~/console/rendering/clean.ts";

test.each([
  ["a colour", "a\x1b[31mred\x1b[0m b", "ared b"],
  ["a title ended by BEL", "a\x1b]0;owned\x07b", "ab"],
  ["a link ended by ST", "a\x1b]8;;https://x.example\x1b\\b\x1b]8;;\x1b\\c", "abc"],
  ["an 8-bit sequence", "a\x9b5;5Hb\x9d0;owned\x9cc", "abc"],
  ["a charset choice", "a\x1b(Bb\x1b7c", "abc"],
  ["control characters", "a\x07b\r\x08c\x7f\n\td", "abc\n\td"],
])("%s is removed", (_, text, expected) => {
  expect(clean(text)).toBe(expected);
});

test.each([
  ["a title", "see \x1b]0;rest of the line\nnext line", "see ]0;rest of the line\nnext line"],
  ["a title ended on a later line", "\x1b]0;one\ntwo\x07", "]0;one\ntwo"],
  ["a device string", "see \x1bPrest\nnext", "see Prest\nnext"],
  ["a colour", "see \x1b[31\nnext", "see [31\nnext"],
  ["a bare escape", "see \x1b\nnext\x1b", "see \nnext"],
  ["an 8-bit title", "see \x9drest", "see rest"],
])("an unterminated sequence in %s hides no text", (_, text, expected) => {
  expect(clean(text)).toBe(expected);
});
