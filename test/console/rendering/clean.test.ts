import { expect, test } from "bun:test";
import { clean, exposed } from "~/console/rendering/clean.ts";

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

test.each([
  ["a sequence that would hide a second command", "ls \x1b]0;; rm -rf data\x07", "ls <U+001B>]0;; rm -rf data<U+0007>"],
  ["a return that would write over the line", "rm -rf data\recho ok", "rm -rf data<U+000D>echo ok"],
  ["text that reads backwards", "rm notes\u202etxt.exe", "rm notes<U+202E>txt.exe"],
  ["a space without width", "a\u200bb", "a<U+200B>b"],
  ["a space that is not a space", "rm\u00a0-rf\u3000a", "rm<U+00A0>-rf<U+3000>a"],
  ["a letter that shows nothing", "rm a\u3164b", "rm a<U+3164>b"],
])("a command to approve shows %s", (_name, command, shown) => {
  expect(exposed(command)).toBe(shown);
});

test("a command to approve keeps its lines, tabs, spaces, accents and emoji", () => {
  const command = "echo 'é  ⚠️ 日本'\n\tls";
  expect(exposed(command)).toBe(command);
});
