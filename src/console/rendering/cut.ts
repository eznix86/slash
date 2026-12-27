const graphemes = new Intl.Segmenter();

export function cut(text: string, room: number) {
  const flat = Bun.stripANSI(text)
    .replace(/[\s\p{Cc}]+/gu, " ")
    .trim();
  return clip(flat, room);
}

export function clip(flat: string, room: number) {
  if (Bun.stringWidth(flat) <= room) return flat;
  const characters: string[] = [];
  let width = 0;
  for (const { segment } of graphemes.segment(flat)) {
    width += Bun.stringWidth(segment);
    if (width >= room) break;
    characters.push(segment);
  }
  while (characters.length > 0 && Bun.stringWidth(characters.join("")) >= room) characters.pop();
  return room > 0 ? `${characters.join("")}…` : "";
}
