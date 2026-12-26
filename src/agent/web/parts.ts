export const PART_BYTES = 32_000;
export const PART_LINES = 1500;

export type Part = { text: string; next?: number };

export function partOf(text: string, start: number): Part {
  if (start > 0 && start >= text.length) throw new Error(`The page has only ${text.length} characters`);
  const rest = text.slice(start, start + PART_BYTES);
  const fitting = rest.slice(0, new TextEncoder().encodeInto(rest, new Uint8Array(PART_BYTES)).read);
  const lines = fitting.split("\n");
  const most = lines.length > PART_LINES ? `${lines.slice(0, PART_LINES).join("\n")}\n` : fitting;
  if (start + most.length >= text.length) return { text: most };
  const lineEnd = most.lastIndexOf("\n") + 1;
  const taken = lineEnd > most.length / 2 ? most.slice(0, lineEnd) : most;
  return { text: taken, next: start + taken.length };
}
