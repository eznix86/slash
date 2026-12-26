import { expect, test } from "bun:test";
import { createTranscription } from "~/console/rendering/transcription.ts";

function written(...chunks: string[]) {
  const transcription = createTranscription();
  for (const chunk of chunks) transcription.write(Buffer.from(chunk));
  return transcription;
}

test("a rewritten line keeps its last state", () => {
  expect(written("10%\r55%\r\x1b[Kdone\r\n").text()).toBe("done");
  expect(written("one\ntwo\n\x1b[2A\r\x1b[2Kfirst\x1b[2B").text()).toBe("first\ntwo");
});

test("colours, titles and controls are dropped, also when a sequence comes in two parts", () => {
  expect(written("\x1b[3", "1mred\x1b[0m\x1b]0;title", "\x07 a\tb\x07").text()).toBe("red a\tb");
});

test("what a full-screen program draws is left out, and its modes can be turned off again", () => {
  const vim = written("before\r\n\x1b[?1049h\x1b[?25ldrawn\r\n");
  expect(vim.text()).toBe("before");
  expect(vim.restoring()).toBe("\x1b[?1049l\x1b[?25h");
  expect(written("\x1b[?1049hx\x1b[?1049lafter").restoring()).toBe("");
});

test("only the last lines are kept", () => {
  const lines = written(Array.from({ length: 1000 }, (_, index) => `${index}\r\n`).join(""))
    .text()
    .split("\n");
  expect(lines.at(0)).toBe("801");
  expect(lines.at(-1)).toBe("999");
});

test("colours, focus reports and kitty keys that a killed program left on are turned off", () => {
  const killed = written("\x1b[>1u\x1b[?1004h\x1b[31mred");
  expect(killed.restoring()).toBe("\x1b[?1004l\x1b[<1u\x1b[0m");
  expect(written("\x1b[?1049h\x1b[>5u").restoring()).toBe("\x1b[<1u\x1b[?1049l");
  expect(written("\x1b[>1u\x1b[<u").restoring()).toBe("");
});

test("a lone escape is one character, and a long image is dropped whole", () => {
  expect(written("\x1b\x1b[0mhello").text()).toBe("hello");
  expect(written("\x1b]1337;File=", "A".repeat(5000), "B".repeat(5000), "\x07after").text()).toBe("after");
  expect(written("\x1bPq", "#".repeat(5000), "tail\x1b", "\\after").text()).toBe("after");
});

test("columns are cells of the screen, not units of the text", () => {
  expect(written("漢字ab\r\x1b[4Cxy").text()).toBe("漢字xy");
  expect(written("👍ab\r\x1b[2Cx").text()).toBe("👍xb");
  expect(written("漢字\rx").text()).toBe("x 字");
});
