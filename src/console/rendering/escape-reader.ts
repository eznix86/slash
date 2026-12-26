const LONGEST_SEQUENCE = 4096;

const PLAIN = String.raw`(?<text>[^\p{Cc}]+)`;
const CSI = String.raw`\x1b\[(?<parameter>[0-?]*)(?<middle>[ -/]*)(?<command>[@-~])`;
const STRING = String.raw`(?<string>\x1b[\]PX^_][^\x07\x1b]*(?:\x07|\x1b\\))`;
const ESCAPE = String.raw`\x1b(?![\[\]PX^_])(?<between>[ -/]*)(?<final>[0-~])`;
const CONTROL = String.raw`(?<control>(?!\x1b)\p{Cc})`;
const TOKEN = new RegExp(`${PLAIN}|${CSI}|${STRING}|${ESCAPE}|${CONTROL}`, "guy");

const STRING_START = new RegExp(String.raw`^\x1b[\]PX^_]`);
const UNFINISHED_STRING = new RegExp(String.raw`^\x1b[\]PX^_][^\x07\x1b]*\x1b?$`);
const UNFINISHED_SEQUENCE = new RegExp(String.raw`^\x1b(\[[0-?]*[ -/]*|[ -/]*)$`);
const STRING_END = new RegExp(String.raw`\x07|\x1b\\`);

export type Token = { raw: string } & (
  | { kind: "text" }
  | { kind: "control" }
  | { kind: "csi"; parameter: string; middle: string; command: string }
  | { kind: "escape"; between: string; final: string }
  | { kind: "string" }
);

function tokenOf({ 0: raw, groups }: RegExpExecArray): Token {
  const { text, parameter, middle, command, between, final, control } = groups!;
  if (command) return { kind: "csi", raw, parameter: parameter!, middle: middle!, command };
  if (final) return { kind: "escape", raw, between: between!, final };
  if (text) return { kind: "text", raw };
  return { kind: control ? "control" : "string", raw };
}

export function createEscapeReader(take: (token: Token) => void) {
  const decoder = new TextDecoder();
  let isInString = false;
  let unfinished = "";

  function afterString(text: string) {
    const end = STRING_END.exec(text);
    if (!end) {
      unfinished = text.endsWith("\x1b") ? "\x1b" : "";
      return "";
    }
    isInString = false;
    return text.slice(end.index + end[0].length);
  }

  function waitFor(rest: string) {
    if (UNFINISHED_STRING.test(rest)) {
      isInString = rest.length > LONGEST_SEQUENCE;
      unfinished = isInString ? (rest.endsWith("\x1b") ? "\x1b" : "") : rest;
      return true;
    }
    if (STRING_START.test(rest) || !UNFINISHED_SEQUENCE.test(rest)) return false;
    unfinished = rest.length > LONGEST_SEQUENCE ? "" : rest;
    return true;
  }

  function read(written: string) {
    unfinished = "";
    const text = isInString ? afterString(written) : written;
    let at = 0;
    while (at < text.length) {
      TOKEN.lastIndex = at;
      const found = TOKEN.exec(text);
      if (found) {
        at = TOKEN.lastIndex;
        take(tokenOf(found));
      } else if (waitFor(text.slice(at))) return;
      else at++;
    }
  }

  return (chunk: Uint8Array) => read(unfinished + decoder.decode(chunk, { stream: true }));
}
