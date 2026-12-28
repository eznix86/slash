import { expect, test } from "bun:test";
import { HELP } from "~/commands/command-line/command-line.ts";
import { chatHelpPage, helpPage } from "~/commands/command-line/help.ts";
import { optionsParser } from "~/commands/command-line/options.ts";
import { WORDS } from "~/commands/command-line/words.ts";
import { createPalette } from "~/console/rendering/palette.ts";

const plain = createPalette({ NO_COLOR: "1" });
const colored = createPalette({});

const joined = (page: string) => Bun.stripANSI(page).replace(/\s+/g, " ");

const rowsOf = (page: string) => Bun.stripANSI(page).split("\n");

test("piped help is plain text with one line for each command and option", () => {
  expect(HELP).not.toContain("\x1b");
  const lines = rowsOf(HELP);
  for (const [name, { aliases, does }] of Object.entries(WORDS)) {
    const [line] = lines.filter((one) => one.includes(does));
    expect(line).toContain(name);
    for (const alias of aliases) expect(line).toContain(alias);
  }
  for (const { flags, description } of optionsParser().options) {
    expect(lines.filter((one) => one.includes(flags) && one.includes(description))).toHaveLength(1);
  }
});

test("every word has one row, with its short forms", () => {
  const lines = rowsOf(HELP);
  for (const [name, { aliases, position }] of Object.entries(WORDS)) {
    const slash = position === "chat" ? "/" : "";
    const [line, ...more] = lines.filter((one) => one.startsWith(`  ${slash}${name}  `));
    expect(more).toEqual([]);
    expect(line).toBeDefined();
    if (aliases.length > 0) expect(line).toContain(`(${aliases.map((alias) => `${slash}${alias}`).join(", ")})`);
  }
});

test("the help names the words that also work after g", () => {
  const taking = Object.entries(WORDS).filter(([, word]) => "takesGlobal" in word);
  const [line] = rowsOf(HELP).filter((one) => one.startsWith("  g <word>"));
  expect(line!.split(": ")[1]!.split(", ")).toEqual(taking.map(([name]) => name));
});

test("the help of a chat shows the words that take more after them", () => {
  const page = chatHelpPage({ columns: 80, palette: plain });
  for (const form of ["/b <prompt>", "/compact <instructions>", "/settings <name> [value]"]) {
    expect(rowsOf(page).filter((line) => line.startsWith(`  ${form}  `))).toHaveLength(1);
  }
});

test("the help puts its commands in groups with a blank line between", () => {
  const titles = ["Start", "Look back", "Set up", "In scripts", "Options", "While it works"];
  const lines = rowsOf(HELP);
  expect(lines.filter((line) => titles.includes(line))).toEqual(titles);
  for (const title of titles) expect(lines[lines.indexOf(title) - 1]).toBe("");
});

test.each([80, 30])("at %i columns the help fits and holds everything the piped help holds", (columns) => {
  const page = helpPage({ columns, palette: colored });
  expect(rowsOf(page).every((line) => Bun.stringWidth(line) <= columns)).toBe(true);
  expect(joined(page)).toBe(joined(HELP));
});

test("at 80 columns a long description goes on under its own column", () => {
  const lines = rowsOf(helpPage({ columns: 80, palette: plain }));
  const first = lines.findIndex((line) => line.startsWith("  compact "));
  expect(lines[first + 1]).toStartWith(" ".repeat(lines[first]!.indexOf("summarize")));
});

test("at 30 columns the description stands under the name", () => {
  const lines = rowsOf(helpPage({ columns: 30, palette: plain }));
  const first = lines.indexOf("  compact");
  expect(lines[first + 1]).toStartWith("      summarize");
});

test.each([80, 30])("at %i columns the help of a chat leaves out what a chat cannot do", (columns) => {
  const page = chatHelpPage({ columns, palette: plain });
  expect(rowsOf(page).every((line) => Bun.stringWidth(line) <= columns)).toBe(true);
  for (const [name, { inChat }] of Object.entries(WORDS)) {
    expect(new RegExp(`^  /${name}( |$)`, "m").test(page)).toBe(inChat);
  }
  for (const title of ["In scripts", "Options"]) expect(page).not.toContain(title);
});
