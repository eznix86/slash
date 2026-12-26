const PRINTABLE_ASCII = /^[ -~]*$/;
const graphemes = new Intl.Segmenter();

export function cellsOf(text: string) {
  if (PRINTABLE_ASCII.test(text)) return text.split("");
  const cells: string[] = [];
  for (const { segment } of graphemes.segment(text)) {
    const width = Bun.stringWidth(segment);
    if (width === 0 && cells.length > 0) cells[cells.length - 1] += segment;
    else cells.push(segment, ...Array<string>(Math.max(0, width - 1)).fill(""));
  }
  return cells;
}
