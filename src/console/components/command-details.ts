import { type Output, outputLines } from "~/console/components/command-output.ts";
import { clean } from "~/console/rendering/clean.ts";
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

export function commandRows(details: CommandDetails, columns: number, palette: Palette) {
  const { verb, command, mark, branch, trunk, paint = palette.text } = details;
  const [first = "", ...rest] = wrap(`${verb} ${clean(command).trimEnd()}${mark}`, columns - trunk.length - 2);
  const painted = first.startsWith(verb)
    ? `${paint(verb)}${palette.muted(first.slice(verb.length))}`
    : palette.text(first);
  return [`${branch}${painted}`, ...rest.map((line) => `${trunk}  ${palette.muted(line)}`)];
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
