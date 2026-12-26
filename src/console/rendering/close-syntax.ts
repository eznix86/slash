const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const UNFINISHED_MARKER_LINE = /\n[ \t]*[-=*+#`~>]{1,3}[ \t]*$/;
const DELIMITERS = /\\.|`+|\*\*|~~|\*/g;

export function closeOpenSyntax(markdown: string): string {
  const fence = openFence(markdown);
  if (fence) return `${markdown.replace(/\n[`~]*$/, "")}\n${fence}`;
  const trimmed = markdown.replace(UNFINISHED_MARKER_LINE, "").replace(/^[`~*]{1,3}$/, "");
  const settled = openFence(trimmed) ? markdown : trimmed;
  const paragraph = Math.max(settled.lastIndexOf("\n\n") + 1, endOfLastFence(settled));
  return settled.slice(0, paragraph) + closeInline(hideOpenLink(settled.slice(paragraph)));
}

export function openFence(markdown: string) {
  let open: string | undefined;
  for (const line of markdown.split("\n")) {
    const fence = FENCE.exec(line)?.[1];
    if (!fence) continue;
    if (!open) open = fence;
    else if (fence[0] === open[0] && fence.length >= open.length) open = undefined;
  }
  return open;
}

function endOfLastFence(markdown: string) {
  let end = 0;
  let position = 0;
  for (const line of markdown.split("\n")) {
    position += line.length + 1;
    if (FENCE.test(line)) end = Math.min(position, markdown.length);
  }
  return end;
}

function hideOpenLink(text: string) {
  return text.replace(/!?\[([^\]\n]*)\]\([^)\n]*$/, "$1").replace(/(?<=^|\s)!?\[([^\]\n]*)\]?$/, "$1");
}

function closeInline(text: string): string {
  const open: { mark: string; at: number }[] = [];
  for (const { 0: mark, index } of text.matchAll(DELIMITERS)) {
    if (mark.startsWith("\\")) continue;
    const top = open.at(-1);
    const inCode = top?.mark.startsWith("`");
    if (inCode && mark !== top!.mark) continue;
    const before = text[index - 1] ?? " ";
    const after = text[index + mark.length] ?? " ";
    if (top?.mark === mark && (inCode || /\S/.test(before))) open.pop();
    else if (mark.startsWith("`") || /\S/.test(after) || index + mark.length === text.length) {
      open.push({ mark, at: index });
    }
  }
  const last = open.at(-1);
  if (!last) return text;
  if (last.at + last.mark.length === text.length) return closeInline(text.slice(0, last.at).trimEnd());
  const closers = open
    .map(({ mark }) => mark)
    .reverse()
    .join("");
  return text.trimEnd() + closers;
}
