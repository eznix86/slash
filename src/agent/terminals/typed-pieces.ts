const LEAST_MASKED = 6;
const MASK = "[typed by the user]";
const ESCAPE_SEQUENCE = new RegExp(String.raw`\x1b(\[[0-?]*[ -/]*[@-~]|O.|.)?`, "gs");
const RUBS_OUT = new Set(["\x7f", "\b"]);
const CONTROL = /\p{Cc}/u;

type Range = { from: number; to: number };

function occurrencesOf(secret: string, text: string) {
  const found: Range[] = [];
  for (let from = text.indexOf(secret); from >= 0; from = text.indexOf(secret, from + 1)) {
    found.push({ from, to: from + secret.length });
  }
  return found;
}

function cutOffAt(secret: string, text: string, end: number) {
  for (let length = Math.min(secret.length - 1, end); length >= LEAST_MASKED; length--) {
    if (text.slice(end - length, end) === secret.slice(0, length)) return [{ from: end - length, to: end }];
  }
  return [];
}

function joined(ranges: Range[]) {
  const whole: Range[] = [];
  for (const { from, to } of ranges.toSorted((one, other) => one.from - other.from)) {
    const last = whole.at(-1);
    if (last && from <= last.to) last.to = Math.max(last.to, to);
    else whole.push({ from, to });
  }
  return whole;
}

function rowWithout(hidden: Range[], row: string, start: number) {
  let shown = "";
  let at = 0;
  for (const { from, to } of hidden) {
    if (to <= start || from >= start + row.length) continue;
    shown += row.slice(at, Math.max(0, from - start)) + (from >= start ? MASK : "");
    at = to - start;
  }
  return shown + row.slice(at);
}

export function createTypedPieces() {
  const decoder = new TextDecoder();
  const finished = new Set<string>();
  let piece = "";

  function finish() {
    finished.add(piece);
    piece = "";
  }

  return {
    add(bytes: Uint8Array) {
      for (const character of decoder.decode(bytes, { stream: true }).replace(ESCAPE_SEQUENCE, "\n")) {
        if (RUBS_OUT.has(character)) piece = [...piece].slice(0, -1).join("");
        else if (CONTROL.test(character)) finish();
        else piece += character;
      }
    },
    masked(rows: string[]) {
      const secrets = [...finished, piece].map((one) => one.trim()).filter((one) => one.length >= LEAST_MASKED);
      const text = rows.join("");
      let end = 0;
      const ends = rows.map((row) => (end += row.length));
      const hidden = joined(
        secrets.flatMap((secret) => [
          ...occurrencesOf(secret, text),
          ...ends.flatMap((at) => cutOffAt(secret, text, at)),
        ]),
      );
      return rows.map((row, at) => rowWithout(hidden, row, ends[at]! - row.length));
    },
  };
}
