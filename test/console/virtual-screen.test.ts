import { expect, test } from "bun:test";
import { createVirtualScreen, type ScreenSize } from "~/console/rendering/virtual-screen.ts";

function screen(size: ScreenSize = { columns: 20, rows: 5 }) {
  const replies: string[] = [];
  const virtual = createVirtualScreen(size, (reply) => replies.push(reply));
  return {
    ...virtual,
    replies,
    say: (...chunks: string[]) => chunks.map((chunk) => virtual.write(Buffer.from(chunk))).join(""),
    text: () => virtual.lines().join("\n"),
  };
}

test("text goes where the cursor moves put it, and colours are dropped", () => {
  const shown = screen();
  shown.say(
    "\x1b[31mred\x1b[0m\r\nsecond\x1b[1;10Hfar\x1b[3;3H*\x1b[2Bv\x1b[10Cr\x1b[Au\x1b[2Db\x1b[5Gg\x1b[5d\x1b[1Ge",
  );
  expect(shown.text()).toBe("red      far\nsecond\n  *\n    g         bu\ne  v          r");
});

test("erasing a line, the screen, characters, and inserting and deleting them", () => {
  const shown = screen();
  shown.say("abcdefgh\r\nabcdefgh\r\nabcdefgh\r\nabcdefgh\r\nabcdefgh");
  shown.say("\x1b[1;4H\x1b[K\x1b[2;4H\x1b[1K\x1b[3;4H\x1b[2X\x1b[4;4H\x1b[2P\x1b[5;4H\x1b[2@");
  expect(shown.text()).toBe("abc\n    efgh\nabc  fgh\nabcfgh\nabc  defgh");
  shown.say("\x1b[4;3H\x1b[J");
  expect(shown.text()).toBe("abc\n    efgh\nabc  fgh\nab");
  shown.say("\x1b[2;6H\x1b[1J");
  expect(shown.text()).toBe("\n      gh\nabc  fgh\nab");
  shown.say("\x1b[2J");
  expect(shown.text()).toBe("");
});

test("long lines wrap at the last column, and only when something more is written", () => {
  const shown = screen({ columns: 5, rows: 3 });
  shown.say("abcde");
  expect(shown.cursor()).toMatchObject({ row: 0, column: 4 });
  shown.say("\r\nfghij", "k");
  expect(shown.text()).toBe("abcde\nfghij\nk");
  shown.say("\x1b[?7l\x1b[1;1H123456789");
  expect(shown.text()).toBe("12349\nfghij\nk");
});

test("lines that leave the top are kept once for the next look, with a limit", () => {
  const shown = screen({ columns: 10, rows: 3 });
  shown.say("1\r\n2\r\n3\r\n4\r\n5");
  expect(shown.text()).toBe("3\n4\n5");
  expect(shown.takeScrolled()).toEqual({ lines: ["1", "2"], dropped: 0 });
  expect(shown.takeScrolled()).toEqual({ lines: [], dropped: 0 });
  shown.say(Array.from({ length: 1000 }, (_, at) => `\r\nl${at}`).join(""));
  const { lines, dropped } = shown.takeScrolled();
  expect(lines.length).toBe(200);
  expect(lines.at(-1)).toBe("l996");
  expect(dropped).toBe(800);
});

test("a scroll region keeps the lines around it, and reverse index scrolls it down", () => {
  const shown = screen();
  shown.say("top\r\na\r\nb\r\nc\r\nbottom\x1b[2;4r\x1b[4;1H\nd");
  expect(shown.text()).toBe("top\nb\nc\nd\nbottom");
  shown.say("\x1b[2;1H\x1bMz");
  expect(shown.text()).toBe("top\nz\nb\nc\nbottom");
  shown.say("\x1b[3;1H\x1b[L+");
  expect(shown.text()).toBe("top\nz\n+\nb\nbottom");
  shown.say("\x1b[2;1H\x1b[M");
  expect(shown.text()).toBe("top\n+\nb\n\nbottom");
  shown.say("\x1b[S");
  expect(shown.text()).toBe("top\nb\n\n\nbottom");
  shown.say("\x1b[T");
  expect(shown.text()).toBe("top\n\nb\n\nbottom");
  expect(shown.takeScrolled().lines).toEqual([]);
});

test("the alternate screen is drawn apart, and the first screen comes back", () => {
  const shown = screen();
  shown.say("shell$ vi\r\n\x1b[?1049h\x1b[H\x1b[2Jfull screen\r\n\n\n\n\n\nmore");
  expect(shown.text()).toBe("\n\n\n\nmore");
  expect(shown.takeScrolled().lines).toEqual([]);
  shown.say("\x1b[?1049l");
  expect(shown.text()).toBe("shell$ vi");
  expect(shown.cursor()).toMatchObject({ row: 1, column: 0 });
});

test("wide characters take two columns, and writing over half of one removes it", () => {
  const shown = screen({ columns: 7, rows: 3 });
  shown.say("漢字漢x");
  expect(shown.text()).toBe("漢字漢x");
  shown.say("\x1b[1;2H.\x1b[2;7H漢");
  expect(shown.text()).toBe(" .字漢x\n\n漢");
});

test("tabs stop every eight columns unless the program sets its own", () => {
  const shown = screen({ columns: 30, rows: 3 });
  shown.say("a\tb\tc\r\n\x1b[3g\x1b[5G\x1bH\r.\t!");
  expect(shown.text()).toBe("a       b       c\n.   !");
});

test("line drawing characters are read as lines", () => {
  const shown = screen();
  shown.say("\x1b(0lqqk\x1b(B\r\n\x1b)0\x0ex\x0f x");
  expect(shown.text()).toBe("┌──┐\n│ x");
});

test("the questions a program asks the terminal are answered", () => {
  const shown = screen();
  shown.say("ab\x1b[6n\x1b[5n\x1b[c\x1b[>c\x1b[18t\x1b[?6n\x1b[?2004$p");
  expect(shown.replies).toEqual([
    "\x1b[1;3R",
    "\x1b[0n",
    "\x1b[?62;22c",
    "\x1b[>0;0;0c",
    "\x1b[8;5;20t",
    "\x1b[?1;3R",
    "\x1b[?2004;2$y",
  ]);
});

test("a sequence or a character split over two chunks is still read", () => {
  const shown = screen();
  const bytes = Buffer.from("é\x1b[2;3H漢\x1b]0;title\x07!");
  for (const byte of bytes) shown.write(Uint8Array.of(byte));
  expect(shown.text()).toBe("é\n  漢!");
});

test("a new size keeps what fits, and the lines pushed off the top are kept", () => {
  const shown = screen({ columns: 10, rows: 4 });
  shown.say("one\r\ntwo\r\nthree\r\nfour");
  shown.resize({ columns: 3, rows: 2 });
  expect(shown.text()).toBe("thr\nfou");
  expect(shown.takeScrolled().lines).toEqual(["one", "two"]);
  shown.resize({ columns: 10, rows: 4 });
  expect(shown.text()).toBe("three\nfour");
});

test("what a visitor is shown leaves out the questions and keeps them off the first screen", () => {
  const shown = screen();
  const seen = shown.say("a\x1b[6n\x1b]11;?\x07\x1b[>1u\x1b[?1049h\x1b[31mb");
  expect(seen).toBe("a\x1b[H\x1b[2J\x1b[31mb");
});

test("painting the screen again gives the same screen, cursor and modes", () => {
  const first = screen();
  first.say("\x1b[?1h\x1b[?25lone\r\n\r\n漢 three\x1b[2;4H");
  const again = screen();
  again.say(first.paint());
  expect(again.text()).toBe(first.text());
  expect(again.cursor()).toEqual(first.cursor());
  expect(again.usesApplicationCursor()).toBe(true);
});

test("a count in a sequence is never larger than the screen", () => {
  const shown = screen({ columns: 10, rows: 3 });
  for (const command of "ABCDEFGIZX@PLMSTbd") shown.say(`ab\x1b[9999999999${command}`);
  shown.say("\x1b[1;1H\x1b[2J\x1b[9999999999I!\x1b[9999999999Z?");
  expect(shown.text()).toContain("?");
});

test("inserting characters pushes what passes the right edge out", () => {
  const shown = screen({ columns: 5, rows: 2 });
  shown.say("abcde\x1b[1;1H\x1b[2@\r\nab漢c\x1b[2;1H\x1b[2@");
  shown.resize({ columns: 10, rows: 2 });
  expect(shown.text()).toBe("  abc\n  ab");
});

test("a visitor's own scrollback is not erased, and a reset stays on the screen of the visit", () => {
  const shown = screen();
  expect(shown.say("\x1b[3J")).toBe("");
  const reset = shown.say("\x1bc");
  expect(reset).not.toContain("\x1bc");
  expect(reset).toContain("\x1b[2J");
  expect(reset).toContain("\x1b[?1000l");
});

test("painting the screen again keeps the colours, and goes on in the present one", () => {
  const first = screen();
  first.say("\x1b[31mred\x1b[0m plain \x1b[1;38;5;208;44mboth\x1b[0m\r\n\x1b[32m");
  const painted = first.paint();
  expect(painted).toContain("\x1b[0;31mred\x1b[0m plain \x1b[0;1;38;5;208;44mboth\x1b[0m");
  expect(painted.endsWith("\x1b[0;32m")).toBe(true);
});

test("a row shown in inverse video is marked for the one who sees no colours", () => {
  const shown = screen();
  shown.say("  yes\r\n\x1b[7m  no\x1b[27m\r\n\x1b[7mmaybe\x1b[0m\r\n\x1b[38;5;7mseven");
  expect(shown.marked()).toEqual(["  yes", "> no", "> maybe", "seven"]);
  expect(shown.lines()).toEqual(["  yes", "  no", "maybe", "seven"]);
});

test.each([
  ["in one piece", [`a${"\u0301".repeat(5000)}`]],
  ["one by one", ["a", ...Array<string>(100).fill("\u0301")]],
])("a cell keeps at most 8 combining marks, %s", (_name, chunks) => {
  const screen = createVirtualScreen({ columns: 20, rows: 3 }, () => {});
  for (const chunk of chunks) screen.write(new TextEncoder().encode(chunk));
  expect(screen.lines()).toEqual([`a${"\u0301".repeat(8)}`]);
});
