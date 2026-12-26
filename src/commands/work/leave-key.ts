const PASTE_STARTS = "\x1b[200~";
const PASTE_ENDS = "\x1b[201~";

function unfinishedMark(text: string, mark: string) {
  for (let length = mark.length - 1; length > 0; length--) {
    if (text.endsWith(mark.slice(0, length))) return mark.slice(0, length);
  }
  return "";
}

export function createKeyFinder() {
  let isPasting = false;
  let unfinished = "";

  return (typed: Buffer, keys: readonly string[]) => {
    const text = unfinished + typed.toString("latin1");
    const before = unfinished.length;
    const marks = [PASTE_STARTS, PASTE_ENDS, ...keys];
    for (let at = 0; at < text.length; at++) {
      const mark = marks.find((one) => text.startsWith(one, at));
      if (mark === PASTE_STARTS || mark === PASTE_ENDS) isPasting = mark === PASTE_STARTS;
      else if (mark !== undefined && !isPasting) {
        unfinished = "";
        return { start: Math.max(0, at - before), end: at + mark.length - before };
      }
    }
    unfinished = marks.map((mark) => unfinishedMark(text, mark)).reduce((a, b) => (b.length > a.length ? b : a));
    return undefined;
  };
}
