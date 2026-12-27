export function allowedEdits(word: string, spelling: string) {
  return word.length >= 6 && word[0] === spelling[0] ? 2 : 1;
}

export function editsBetween(from: string, to: string) {
  let earlier: number[] = [];
  let last = Array.from({ length: to.length + 1 }, (_, at) => at);
  for (let row = 1; row <= from.length; row++) {
    const next = [row];
    for (let column = 1; column <= to.length; column++) {
      const kept = from[row - 1] === to[column - 1] ? 0 : 1;
      const isSwapped = from[row - 1] === to[column - 2] && from[row - 2] === to[column - 1];
      const swapped = isSwapped ? earlier[column - 2]! + 1 : Infinity;
      next.push(Math.min(last[column]! + 1, next[column - 1]! + 1, last[column - 1]! + kept, swapped));
    }
    earlier = last;
    last = next;
  }
  return last[to.length]!;
}
