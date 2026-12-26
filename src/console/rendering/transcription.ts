import { cellsOf } from "~/console/rendering/cells.ts";
import { createEscapeReader, type Token } from "~/console/rendering/escape-reader.ts";

const KEPT_LINES = 200;
const WIDEST_LINE = 4000;

const ALTERNATE_SCREEN = new Set(["47", "1047", "1049"]);

const TURNED_OFF_BY: Record<string, "h" | "l"> = {
  "1": "l",
  "25": "h",
  "47": "l",
  "1000": "l",
  "1002": "l",
  "1003": "l",
  "1004": "l",
  "1006": "l",
  "1047": "l",
  "1049": "l",
  "2004": "l",
};

export function createTranscription() {
  const lines: string[][] = [[]];
  const kittyKeys = { main: 0, alternate: 0 };
  let isStyled = false;
  const changedModes = new Set<string>();
  let row = 0;
  let column = 0;
  let isAlternate = false;

  const line = () => lines[row]!;

  function print(text: string) {
    const cells = cellsOf(text.slice(0, WIDEST_LINE));
    const kept = line();
    while (kept.length < column) kept.push(" ");
    if (kept[column] === "") kept[column - 1] = " ";
    for (let after = column + cells.length; kept[after] === ""; after++) kept[after] = " ";
    kept.splice(column, cells.length, ...cells);
    kept.length = Math.min(kept.length, WIDEST_LINE);
    column = Math.min(column + cells.length, WIDEST_LINE);
  }

  function down(count: number) {
    for (let step = 0; step < Math.min(count, KEPT_LINES); step++) {
      if (++row === lines.length) lines.push([]);
      if (lines.length > KEPT_LINES) {
        lines.shift();
        row--;
      }
    }
  }

  function control(character: string) {
    if (character === "\r") column = 0;
    else if (character === "\n") {
      down(1);
      column = 0;
    } else if (character === "\b") column = Math.max(0, column - 1);
    else if (character === "\t") print("\t");
  }

  function erase(parameter: string) {
    if (parameter === "1") line().splice(0, column, ...Array<string>(column).fill(" "));
    else line().length = parameter === "2" ? 0 : Math.min(line().length, column);
  }

  function mode(parameter: string, command: string) {
    if (command !== "h" && command !== "l") return;
    for (const one of parameter.slice(1).split(";")) {
      if (ALTERNATE_SCREEN.has(one)) isAlternate = command === "h";
      if (!(one in TURNED_OFF_BY)) continue;
      if (command === TURNED_OFF_BY[one]) changedModes.delete(one);
      else changedModes.add(one);
    }
  }

  function kitty(parameter: string) {
    const screen = isAlternate ? "alternate" : "main";
    const count = Number.parseInt(parameter.slice(1), 10);
    if (parameter.startsWith(">")) kittyKeys[screen]++;
    else if (parameter.startsWith("<")) kittyKeys[screen] = Math.max(0, kittyKeys[screen] - (count || 1));
    else if (parameter.startsWith("=")) kittyKeys[screen] = count ? 1 : 0;
  }

  function sequence(parameter: string, command: string) {
    if (parameter.startsWith("?")) return mode(parameter, command);
    if (command === "u") return kitty(parameter);
    if (command === "m" && /^[\d;:]*$/.test(parameter)) isStyled = !/^0*$/.test(parameter);
    if (isAlternate) return;
    const count = Number.parseInt(parameter, 10) || 1;
    if (command === "K") erase(parameter);
    else if (command === "G") column = Math.min(count, WIDEST_LINE) - 1;
    else if (command === "C") column = Math.min(column + count, WIDEST_LINE);
    else if (command === "D") column = Math.max(0, column - count);
    else if (command === "A" || command === "F") row = Math.max(0, row - count);
    else if (command === "B" || command === "E") down(count);
    else if (command === "J" && (parameter === "2" || parameter === "3")) {
      lines.splice(0, lines.length, []);
      row = column = 0;
    } else if (command === "J") {
      erase("0");
      lines.length = row + 1;
    }
    if (command === "E" || command === "F") column = 0;
  }

  function take(token: Token) {
    if (token.kind === "csi") sequence(token.parameter, token.command);
    else if (isAlternate) return;
    else if (token.kind === "text") print(token.raw);
    else if (token.kind === "control") control(token.raw);
  }

  const read = createEscapeReader(take);

  function restoring() {
    const popped = (count: number) => (count > 0 ? `\x1b[<${count}u` : "");
    const modes = [...changedModes].map((one) => `\x1b[?${one}${TURNED_OFF_BY[one]}`).join("");
    const alternate = isAlternate ? popped(kittyKeys.alternate) : "";
    return `${alternate}${modes}${popped(kittyKeys.main)}${isStyled ? "\x1b[0m" : ""}`;
  }

  return {
    write: read,
    text: () =>
      lines
        .map((cells) => cells.join("").trimEnd())
        .join("\n")
        .replace(/^\n+|\n+$/g, ""),
    isMidLine: () => column > 0,
    restoring,
  };
}

export type Transcription = ReturnType<typeof createTranscription>;
