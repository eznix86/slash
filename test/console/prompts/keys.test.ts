import { expect, test } from "bun:test";
import { editInput, emptyInput, renderInput } from "~/console/prompts/input.ts";
import { createKeyReader, type Key } from "~/console/prompts/keys.ts";
import { createList, editList, matching, renderList } from "~/console/prompts/list.ts";
import { createPalette } from "~/console/rendering/palette.ts";

const bytes = (text: string) => new TextEncoder().encode(text);
const named = (name: Exclude<Key, { name: "text" }>["name"]): Key => ({ name });
const typed = (text: string): Key => ({ name: "text", text });

function read(...chunks: (string | Uint8Array)[]) {
  const reader = createKeyReader();
  return chunks.flatMap((chunk) => reader.read(typeof chunk === "string" ? bytes(chunk) : chunk));
}

const textOf = (keys: Key[]) => keys.reduce(editInput, emptyInput);

test("several characters in one read are text and keys in order", () => {
  expect(read("ab\x7fc\r")).toEqual([typed("ab"), named("backspace"), typed("c"), named("enter")]);
  expect(read("\x15\x17\x10\x0e\x03")).toEqual(["clear", "deleteWord", "up", "down", "cancel"].map(named as never));
});

test("arrows, Home, End and Delete are read in each spelling, and unknown sequences are dropped", () => {
  const keys = read("\x1b[A\x1b[B\x1bOC\x1b[D\x1b[H\x1b[4~\x1b[3~\x1b[15~\x1b[1;5A");
  expect(keys).toEqual(["up", "down", "right", "left", "home", "end", "delete"].map(named as never));
});

test("a key split over several reads is one key", () => {
  expect(read("\x1b", "[", "A")).toEqual([named("up")]);
  const accented = bytes("é🚀");
  expect(read(accented.slice(0, 1), accented.slice(1, 4), accented.slice(4))).toEqual([typed("é"), typed("🚀")]);
});

test("Escape alone is told apart once nothing follows it", () => {
  const reader = createKeyReader();
  expect(reader.read(bytes("\x1b"))).toEqual([]);
  expect(reader.isUnfinished()).toBe(true);
  expect(reader.flush()).toEqual([named("escape")]);
});

test("a bracketed paste is text only, also when its markers are split, and never submits", () => {
  const url = `https://example.com/callback?code=${"x".repeat(5000)}`;
  const paste = `\x1b[200~${url}\r\n\x1b[31m\x03more\x1b[201~`;
  const chunks = [paste.slice(0, 3), paste.slice(3, -4), paste.slice(-4, -2), paste.slice(-2)];
  expect(read(...chunks)).toEqual([{ name: "text", text: `${url}\nmore`, isPasted: true }]);
});

test("editing moves over whole characters and words", () => {
  expect(textOf(read("one two", "\x17"))).toEqual({ before: "one ", after: "" });
  expect(textOf(read("a👨‍👩‍👧b", "\x1b[D\x7f"))).toEqual({ before: "a", after: "b" });
  expect(textOf(read("abc", "\x1b[H", "x", "\x1b[F", "y"))).toEqual({ before: "xabcy", after: "" });
  expect(textOf(read("abc", "\x15z"))).toEqual({ before: "z", after: "" });
});

test("a secret shows one dot per character and nothing of itself", () => {
  const input = textOf(read("sk-é", "\x1b[D"));
  const lines = renderInput({ label: "Key", input, isSecret: true }, createPalette({ NO_COLOR: "1" }));
  expect(lines.map(Bun.stripANSI)).toEqual(["Key", "› ••••"]);
});

const options = Array.from({ length: 22 }, (_, index) => ({
  value: `alpha/model-${index}`,
  label: `Model ${index}`,
  hint: `alpha/model-${index}`,
  tag: index === 15 ? "current" : undefined,
}));
const plain = createPalette({ NO_COLOR: "1" });

test("a list shows ten rows around the chosen one, and says how many more there are", () => {
  const list = createList(options, "alpha/model-15");
  const lines = renderList("Choose", options, list, 60, plain);
  expect(lines.slice(0, 4)).toEqual(["Choose", "", "Filter: ", "  Model 10  alpha/model-10"]);
  expect(lines).toContain("› Model 15  alpha/model-15  current");
  expect(lines.slice(-3)).toEqual(["  … 12 more", "", "↑↓ select · enter confirm · esc cancel"]);
});

test("typing filters, and up and down wrap around what is left", () => {
  let list = createList(options);
  for (const key of read("model-2")) list = editList(options, list, key);
  expect(matching(options, list).map((option) => option.label)).toEqual(["Model 2", "Model 20", "Model 21"]);
  list = editList(options, list, named("up"));
  expect(list.selected).toBe(2);
  expect(editList(options, list, named("down")).selected).toBe(0);
});

test("narrow windows cut rows, and colors follow COLORFGBG and NO_COLOR", () => {
  for (const line of renderList("Choose a very long title here", options, createList(options), 24, plain)) {
    expect(Bun.stringWidth(line)).toBeLessThanOrEqual(24);
  }
  expect(createPalette({}).muted("x")).toBe("\x1b[38;5;250mx\x1b[0m");
  expect(createPalette({ COLORFGBG: "0;15" }).muted("x")).toBe("\x1b[38;5;241mx\x1b[0m");
  expect(createPalette({ NO_COLOR: "1" }).strong("x")).toBe("x");
});

test("ESC with another key in the same read is one Alt key, which never cancels", () => {
  expect(read("\x1bb\x1bf\x1b\x7f\x1b\b")).toEqual(
    ["wordLeft", "wordRight", "deleteWord", "deleteWord"].map(named as never),
  );
  expect(read("a\x1bx\x1bé\x1b🚀\x1b\r\x1b\x1b[Ab")).toEqual([typed("a"), typed("b")]);
});

test("Alt+b and Alt+f move by word and Alt+Backspace deletes one", () => {
  expect(textOf(read("one two", "\x1bb"))).toEqual({ before: "one ", after: "two" });
  expect(textOf(read("one two", "\x1bb", "\x1bb", "\x1bf"))).toEqual({ before: "one", after: " two" });
  expect(textOf(read("one two", "\x1b\x7f"))).toEqual({ before: "one ", after: "" });
});

test("a list fits in the window, with its title, filter, chosen row and help", () => {
  for (const [rows, shown, blanks] of [
    [5, 1, 0],
    [8, 4, 0],
    [14, 10, 0],
    [40, 10, 2],
    [1, 1, 0],
  ] as const) {
    const lines = renderList("Choose", options, createList(options, "alpha/model-15"), 60, plain, rows);
    expect(lines).toHaveLength(shown + 4 + blanks);
    expect(lines).toContain("› Model 15  alpha/model-15  current");
    expect([lines[0], lines[blanks ? 2 : 1], lines.at(-1)]).toEqual([
      "Choose",
      "Filter: ",
      "↑↓ select · enter confirm · esc cancel",
    ]);
  }
});

test("ctrl+c in the kitty keyboard mode still cancels", () => {
  expect(createKeyReader().read(Buffer.from("\x1b[99;5u"))).toEqual([{ name: "cancel" }]);
});
