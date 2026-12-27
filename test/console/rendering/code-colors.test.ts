import { expect, test } from "bun:test";
import { painterFor } from "~/console/rendering/code-colors.ts";
import { renderMarkdown } from "~/console/rendering/markdown.ts";
import { createPalette } from "~/console/rendering/palette.ts";

const palette = createPalette({});
const paint = (language: string, line: string) => painterFor(language, palette)!(line);

const LANGUAGES = "ts json python php sh go rust ruby java c cpp cs sql yaml toml html xml css diff".split(" ");
const AWKWARD = [
  `const s = "open`,
  `it's a 'quote' \\`,
  "# don't stop",
  "/* open 中文 🎉 \u2028 */ x",
  "`${a}` \\\\ <!-- <a href='x",
  `"${'\\"'.repeat(50_000)}`,
  "/*".repeat(50_000),
  "a".repeat(100_000),
  `${" ".repeat(100_000)}key:`,
  "\ta\t= 0x1F;",
  "",
];

test.each(LANGUAGES)("painted %s reads exactly as the source does", (language) => {
  for (const line of AWKWARD) expect(Bun.stripANSI(paint(language, line))).toBe(line);
});

test.each([
  ["ts", "// don't", "const"],
  ["python", "# it's here", "return"],
])("an apostrophe in a %s comment leaves the next line alone", (language, comment, keyword) => {
  paint(language, comment);
  expect(paint(language, `${keyword} x`)).toBe(`${palette.code.keyword(keyword)} x`);
});

test("an apostrophe inside a word starts no string", () => {
  expect(paint("sh", "echo don't")).toBe(`${palette.code.keyword("echo")} don't`);
});

test("a file path picks the language of its extension, and an unknown one stays plain", () => {
  expect(painterFor("src/cart.ts", palette)).toBeDefined();
  expect(painterFor("notes.txt", palette)).toBeUndefined();
  expect(painterFor("ts", createPalette({ NO_COLOR: "1" }))).toBeUndefined();
});

const fenced = (language: string) =>
  `before\n\n- item\n\n  \`\`\`${language}\n  const a = "x"; // y\n  def f(): return 1\n\n  \`\`\`\n\n> \`\`\`${language}\n> x = 'z'\n> \`\`\``;

const rendered = (markdown: string, shown = palette) => renderMarkdown(markdown, { columns: 40, palette: shown });

test.each(["ts", "python"])("a fenced %s block gets the code tones and keeps its text", (language) => {
  const painted = rendered(fenced(language));
  expect(painted).toContain(palette.code.string('"x"'));
  expect(painted).toContain(palette.code.string("'z'"));
  expect(Bun.stripANSI(painted)).toBe(Bun.stripANSI(Bun.markdown.ansi(fenced(language), { columns: 40 })));
});

test("a block with no known language keeps the look of the renderer", () => {
  expect(rendered(fenced("text"))).toBe(Bun.markdown.ansi(fenced("text"), { columns: 40 }));
});
