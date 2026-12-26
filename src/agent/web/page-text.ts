const MOST_BREAKS = 3;
export const MOST_CHARACTERS = 2_000_000;

export function pageText() {
  const pieces: string[] = [];
  let worded = 0;
  let size = 0;

  function cutEnd(cut: string) {
    let removed = "";
    while (pieces.length > 0) {
      const last = pieces.pop()!;
      let end = last.length;
      while (end > 0 && cut.includes(last[end - 1]!)) end--;
      removed += last.slice(end);
      if (end === 0) continue;
      pieces.push(last.slice(0, end));
      break;
    }
    return removed;
  }

  const isFull = () => size >= MOST_CHARACTERS;

  function breakLines(lines: number) {
    if (pieces.length === 0) return;
    const broken = cutEnd(" \n").split("\n").length - 1;
    pieces.push("\n".repeat(Math.min(Math.max(lines, broken), MOST_BREAKS)));
  }

  function add(piece: string) {
    if (piece === "" || isFull()) return;
    size += piece.length;
    pieces.push(piece.slice(0, piece.length - Math.max(size - MOST_CHARACTERS, 0)).toWellFormed());
    if (piece.trim() !== "") worded++;
  }

  return {
    breakLines,
    words(words: string) {
      const collapsed = words.replace(/\s+/g, " ");
      const isAfterSpace = pieces.length === 0 || /\s/.test(pieces.at(-1)!.at(-1)!);
      add(isAfterSpace ? collapsed.trimStart() : collapsed);
    },
    between(separator: string) {
      cutEnd(" ");
      add(separator);
    },
    verbatim: add,
    wordsSoFar: () => worded,
    isFull,
    text() {
      const text = pieces.join("").trim();
      const cut = `[The page is cut here: its text is over ${MOST_CHARACTERS.toLocaleString("en")} characters]`;
      return isFull() ? `${text}\n\n${cut}` : text;
    },
  };
}
