const graphemes = new Intl.Segmenter();

export function cut(text: string, room: number) {
  const flat = Bun.stripANSI(text)
    .replace(/[\s\p{Cc}]+/gu, " ")
    .trim();
  if (Bun.stringWidth(flat) <= room) return flat;
  const characters = Array.from(graphemes.segment(flat), ({ segment }) => segment);
  while (characters.length > 0 && Bun.stringWidth(characters.join("")) >= room) characters.pop();
  return room > 0 ? `${characters.join("")}…` : "";
}
