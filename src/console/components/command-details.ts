import { type Output, outputLines } from "~/console/components/command-output.ts";
import { exposed } from "~/console/rendering/clean.ts";
import type { Palette } from "~/console/rendering/palette.ts";

export type CommandDetails = {
  verb: string;
  command: string;
  mark: string;
  output?: Output;
  branch: string;
  trunk: string;
  paint?: (verb: string) => string;
};

function wrap(text: string, width: number) {
  return text
    .split("\n")
    .flatMap((line) =>
      Bun.wrapAnsi(line.replaceAll("\t", "    "), Math.max(1, width), { hard: true, trim: false }).split("\n"),
    );
}

export function commandLines(details: CommandDetails, palette: Palette) {
  const { verb, command, mark, branch, trunk, paint = palette.text } = details;
  const [first = "", ...rest] = exposed(command).trimEnd().replaceAll("\t", "    ").split("\n");
  const head = `${branch}${paint(verb)} ${palette.muted(first)}`;
  const lines = [head, ...rest.map((line) => `${trunk}  ${palette.muted(line)}`)];
  lines[lines.length - 1] += palette.muted(mark);
  return lines;
}

export function outputRows(
  { output, trunk }: Pick<CommandDetails, "output" | "trunk">,
  columns: number,
  palette: Palette,
) {
  if (!output) return [];
  const bar = `${trunk}${palette.dim("│ ")}`;
  return outputLines(output).flatMap(({ kind, text }) =>
    kind === "more"
      ? [`${trunk}${palette.dim(text)}`]
      : wrap(text, columns - trunk.length - 2).map((line) => `${bar}${palette.dim(line)}`),
  );
}

export function liveTail(rows: string[], most: number, trunk: string, palette: Palette) {
  if (rows.length <= most) return rows;
  return [`${trunk}${palette.dim("…")}`, ...rows.slice(rows.length - most)];
}
