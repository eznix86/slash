export type Row = { text: string; continued: boolean };

export function toRows(rendered: string, columns: number): Row[] {
  if (!rendered.trim()) return [];
  return rendered
    .replace(/\n+$/, "")
    .split("\n")
    .flatMap((line) =>
      Bun.wrapAnsi(line.replaceAll("\t", "    "), columns, { hard: true, wordWrap: false, trim: false })
        .split("\n")
        .map((text, index) => ({ text, continued: index > 0 })),
    );
}

export function joinRows(rows: Row[]) {
  return rows.map((row, index) => (index === 0 || row.continued ? "" : "\n") + row.text).join("");
}
