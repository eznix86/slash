import { expect, test } from "bun:test";
import { drawLogo } from "~/console/logo.ts";

const BRIGHT = "38;2;53;212;145";
const SHADE = "2;28;154;104";

test("without colors the logo is a leaning S of full and half blocks", () => {
  expect(drawLogo({ NO_COLOR: "1" })).toBe(
    [
      "    ███████████",
      "   ▄███▀▀▀▀▀▀▀▀",
      "   ████",
      "  ███████████",
      "  ▀▀▀▀▀▀████▀",
      "        ████",
      "███████████",
      "▀▀▀▀▀▀▀▀▀▀▀",
      "",
    ].join("\n"),
  );
});

test("a cell where two bars meet has the upper color in front of the lower one", () => {
  const [, second] = drawLogo({ COLORTERM: "truecolor" }).split("\n");
  expect(second).toStartWith(`   \x1b[38;${SHADE}m▄\x1b[0m\x1b[${BRIGHT}m\x1b[48;${SHADE}m▀\x1b[0m`);
});

test("a terminal that does not announce true color gets indexed colors only", () => {
  const drawn = drawLogo({});
  expect(drawn).toContain("\x1b[38;5;");
  expect(drawn).toContain("\x1b[48;5;");
  expect(drawn).not.toContain("8;2;");
});
