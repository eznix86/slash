import { expect, test } from "bun:test";
import { createPalette, type Palette } from "~/console/rendering/palette.ts";

type Color = [number, number, number];

const CUBE = [0, 95, 135, 175, 215, 255];
const WHITE: Color = [255, 255, 255];
const BLACK: Color = [0, 0, 0];

function colorOf256(index: number): Color {
  if (index >= 232) return Array(3).fill(8 + (index - 232) * 10) as Color;
  const cube = index - 16;
  return [CUBE[Math.floor(cube / 36)]!, CUBE[Math.floor(cube / 6) % 6]!, CUBE[cube % 6]!];
}

function colorOf(painted: string): Color {
  const exact = /38;2;(\d+);(\d+);(\d+)/.exec(painted);
  if (exact) return [Number(exact[1]), Number(exact[2]), Number(exact[3])];
  return colorOf256(Number(/38;5;(\d+)/.exec(painted)![1]));
}

function luminance(color: Color) {
  const [red, green, blue] = color.map((channel) => {
    const share = channel / 255;
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
}

function contrast(one: Color, other: Color) {
  const [dark, light] = [luminance(one), luminance(other)].sort((left, right) => left - right);
  return (light! + 0.05) / (dark! + 0.05);
}

const inksOf = ({ code, ...palette }: Palette) =>
  Object.entries({ ...palette, ...code }).filter(
    (entry): entry is [string, (part: string) => string] => typeof entry[1] === "function" && entry[0] !== "background",
  );

test.each([
  ["light", "0;15", WHITE, "truecolor"],
  ["light", "0;15", WHITE, ""],
  ["dark", "15;0", BLACK, "truecolor"],
  ["dark", "15;0", BLACK, ""],
])("every %s color is readable (COLORFGBG %s %o %s)", (_name, COLORFGBG, behind, COLORTERM) => {
  const inks = inksOf(createPalette({ COLORFGBG, COLORTERM }));
  const weak = inks
    .map(([name, paint]) => [name, contrast(colorOf(paint("x")), behind)] as const)
    .filter(([name, ratio]) => ratio < (name === "dim" ? 3 : 4.5));

  expect(inks).toHaveLength(14);
  expect(weak).toEqual([]);
});
