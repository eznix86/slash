export type Pen = { attributes: readonly number[]; foreground: string; background: string };

export const PLAIN_PEN: Pen = { attributes: [], foreground: "", background: "" };

const INVERSE = 7;

const ENDED_BY = new Map([
  [22, [1, 2]],
  [23, [3]],
  [24, [4, 21]],
  [25, [5, 6]],
  [27, [INVERSE]],
  [28, [8]],
  [29, [9]],
]);

const isForeground = (code: number) => (code >= 30 && code <= 37) || (code >= 90 && code <= 97);
const isBackground = (code: number) => (code >= 40 && code <= 47) || (code >= 100 && code <= 107);

export const isInverse = (pen: Pen) => pen.attributes.includes(INVERSE);

export const styleOf = ({ attributes, foreground, background }: Pen) =>
  [...attributes, foreground, background].filter(Boolean).join(";");

export const sgrFor = (style: string) => (style ? `\x1b[0;${style}m` : "\x1b[0m");

export function penAfter(pen: Pen, parameter: string): Pen {
  const codes = parameter.split(";");
  let next = pen;
  for (let at = 0; at < codes.length; at++) {
    const written = codes[at]!;
    const code = Number.parseInt(written, 10) || 0;
    if (code === 38 || code === 48) {
      const length = written.includes(":") ? 1 : codes[at + 1] === "2" ? 5 : 3;
      const colour = codes.slice(at, at + length).join(";");
      next = code === 38 ? { ...next, foreground: colour } : { ...next, background: colour };
      at += length - 1;
    } else next = withCode(next, code);
  }
  return next;
}

function withCode(pen: Pen, code: number): Pen {
  if (code === 0) return PLAIN_PEN;
  if (isForeground(code) || code === 39) return { ...pen, foreground: code === 39 ? "" : String(code) };
  if (isBackground(code) || code === 49) return { ...pen, background: code === 49 ? "" : String(code) };
  const ended = ENDED_BY.get(code);
  if (ended) return { ...pen, attributes: pen.attributes.filter((one) => !ended.includes(one)) };
  const isAttribute = (code >= 1 && code <= 9) || code === 21;
  if (!isAttribute || pen.attributes.includes(code)) return pen;
  return { ...pen, attributes: [...pen.attributes, code] };
}
