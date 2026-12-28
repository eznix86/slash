const ESCAPE = String.fromCharCode(27);
const TOKEN = new RegExp(
  `${ESCAPE}\\[(\\??)([0-9;]*) ?([A-Za-z])|${ESCAPE}(?:\\][^${ESCAPE}\x07]*\x07|[()].|[=>])|\r|\n|[^${ESCAPE}\r\n]+`,
  "g",
);
const characters = new Intl.Segmenter();

export function emulateScreen({ columns, rows }: { columns: number; rows: number }) {
  const lines: string[][] = [[]];
  const continued: boolean[] = [false];
  let row = 0;
  let column = 0;
  let main: { lines: string[][]; continued: boolean[]; row: number; column: number } | undefined;

  const line = () => (lines[row] ??= []);
  const windowTop = () => Math.max(0, lines.length - rows);

  function newLine(isWrap = false) {
    row++;
    column = 0;
    line();
    continued[row] = isWrap;
  }

  function print(character: string) {
    const width = Bun.stringWidth(character);
    if (width === 0) return;
    if (column + width > columns) newLine(true);
    line()[column] = character;
    for (let extra = 1; extra < width; extra++) line()[column + extra] = "";
    column += width;
  }

  function replace(shown: NonNullable<typeof main>) {
    lines.splice(0, lines.length, ...shown.lines);
    continued.splice(0, continued.length, ...shown.continued);
    ({ row, column } = shown);
  }

  function otherScreen(isOther: boolean) {
    if (isOther && !main) {
      main = { lines: [...lines], continued: [...continued], row, column };
      replace({ lines: [[]], continued: [false], row: 0, column: 0 });
    } else if (!isOther && main) {
      replace(main);
      main = undefined;
    }
  }

  function control(isPrivate: string, parameter: string, command: string) {
    if (isPrivate && parameter === "1049") return otherScreen(command === "h");
    if (isPrivate || ["m", "l", "r", "q"].includes(command)) return;
    if (command === "H") {
      const [down = "1", right = "1"] = parameter.split(";");
      [row, column] = [windowTop() + Number(down || 1) - 1, Number(right) - 1];
      line();
    } else if (command === "A") row = Math.max(windowTop(), row - Number(parameter || 1));
    else if (command === "D") column = Math.max(0, column - Number(parameter || 1));
    else if (command === "C") column = Math.min(columns - 1, column + Number(parameter || 1));
    else if (command === "K") line().length = Math.min(line().length, Math.min(column, columns - 1));
    else if (command === "c") return;
    else if (command === "J") {
      control("", "", "K");
      lines.length = continued.length = row + 1;
    } else throw new Error(`The screen does not know CSI ${parameter}${command}`);
  }

  function reflow() {
    const logical: string[][] = [];
    lines.forEach((cells, index) => {
      if (continued[index] && logical.length > 0) logical.at(-1)!.push(...cells);
      else logical.push([...cells]);
    });
    lines.length = continued.length = 0;
    for (const cells of logical) {
      for (let at = 0; at === 0 || at < cells.length; at += columns) {
        continued.push(at > 0);
        lines.push(cells.slice(at, at + columns));
      }
    }
    row = lines.length - 1;
    column = lines[row]!.length;
  }

  return {
    write(output: string) {
      for (const [token, isPrivate, parameter, command] of output.matchAll(TOKEN)) {
        if (command) control(isPrivate!, parameter!, command);
        else if (token.startsWith(ESCAPE)) continue;
        else if (token === "\r") column = 0;
        else if (token === "\n") newLine();
        else for (const { segment } of characters.segment(token)) print(segment);
      }
    },
    resize(width: number, { reflows = false } = {}) {
      columns = width;
      if (!reflows) return;
      reflow();
      if (!main) return;
      const other = { lines: [...lines], continued: [...continued], row, column };
      replace(main);
      reflow();
      main = { lines: [...lines], continued: [...continued], row, column };
      replace(other);
    },
    text: () =>
      lines
        .map((cells) =>
          Array.from(cells, (cell) => cell ?? " ")
            .join("")
            .trimEnd(),
        )
        .join("\n")
        .trimEnd(),
  };
}
