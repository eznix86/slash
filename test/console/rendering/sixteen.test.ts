import { expect, test } from "bun:test";
import { drawLogo } from "~/console/logo.ts";
import { colorDepth, createPalette } from "~/console/rendering/palette.ts";
import { renderMarkdown } from "~/console/rendering/markdown.ts";

const MARKDOWN = "`code` and **bold**\n\n> quoted\n\n```ts\nconst a = 'b';\n```";
const BEYOND_SIXTEEN = /[34]8;[25];/;

const rendered = (TERM: string, COLORFGBG: string) =>
  renderMarkdown(MARKDOWN, { columns: 60, palette: createPalette({ TERM, COLORFGBG }) });

test.each(["0;15", "15;0"])("a terminal with 16 colors gets no other color, with COLORFGBG %s", (COLORFGBG) => {
  const shown = rendered("xterm", COLORFGBG);

  expect(shown).not.toMatch(BEYOND_SIXTEEN);
  expect(shown).toContain("\x1b[1mcode\x1b[22m");
  expect(shown).toContain("\x1b[2m│ ");
  expect(Bun.stripANSI(shown)).toContain("const a = 'b';");
});

test.each(["xterm-256color", "tmux-256color"])("%s keeps the 256 colors", (TERM) => {
  expect(rendered(TERM, "15;0")).toMatch(BEYOND_SIXTEEN);
});

test.each([
  ["xterm", "", "ansi-16"],
  ["linux", "", "ansi-16"],
  ["screen", "", "ansi-16"],
  ["ansi", "", "ansi-16"],
  ["vt100", "", "ansi-16"],
  ["vt220", "", "ansi-16"],
  ["rxvt", "", "ansi-16"],
  ["xterm-16color", "", "ansi-16"],
  ["xterm-kitty", "", "ansi-256"],
  ["xterm-ghostty", "", "ansi-256"],
  ["alacritty", "", "ansi-256"],
  ["foot", "", "ansi-256"],
  ["tmux-256color", "", "ansi-256"],
  ["something-new", "", "ansi-256"],
  ["xterm", "rxvt", "ansi-256"],
  ["xterm", "truecolor", "ansi-16m"],
])("TERM=%s with COLORTERM=%p gets %s", (TERM, COLORTERM, depth) => {
  expect(colorDepth({ TERM, COLORTERM })).toBe(depth as ReturnType<typeof colorDepth>);
});

test("the logo keeps to the 16 colors", () => {
  expect(drawLogo({ TERM: "xterm" })).not.toMatch(BEYOND_SIXTEEN);
  expect(drawLogo({ TERM: "xterm" })).toContain("\x1b[32m");
});

test("TERM=dumb paints nothing", () => {
  expect(rendered("dumb", "15;0")).not.toContain("\x1b");
  expect(createPalette({ TERM: "dumb" }).strong("x")).toBe("x");
});
