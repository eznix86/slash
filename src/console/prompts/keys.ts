export type Key =
  | { name: "text"; text: string; isPasted?: true }
  | {
      name:
        | "enter"
        | "sendNow"
        | "tab"
        | "endOfInput"
        | "toggleDetails"
        | "cycleThinking"
        | "background"
        | "suspend"
        | "quit"
        | "escape"
        | "cancel"
        | "backspace"
        | "delete"
        | "clear"
        | "deleteWord"
        | "wordLeft"
        | "wordRight"
        | "up"
        | "down"
        | "left"
        | "right"
        | "home"
        | "end"
        | "pageUp"
        | "pageDown";
    };

export function typed(key: Key) {
  return key.name === "text" && !key.isPasted ? key.text : undefined;
}

type Named = Exclude<Key, { name: "text" }>["name"];

const CONTROLS: Record<string, Named> = {
  "\x02": "background",
  "\r": "enter",
  "\n": "enter",
  "\t": "tab",
  "\x03": "cancel",
  "\x04": "endOfInput",
  "\x0f": "toggleDetails",
  "\x14": "cycleThinking",
  "\x1a": "suspend",
  "\x1c": "quit",
  "\x7f": "backspace",
  "\b": "backspace",
  "\x15": "clear",
  "\x17": "deleteWord",
  "\x10": "up",
  "\x0e": "down",
  "\x01": "home",
  "\x05": "end",
};

const SEQUENCES: Record<string, Named> = {
  A: "up",
  B: "down",
  C: "right",
  D: "left",
  H: "home",
  F: "end",
  "1~": "home",
  "7~": "home",
  "4~": "end",
  "8~": "end",
  "3~": "delete",
  "5~": "pageUp",
  "6~": "pageDown",
  "111;5u": "toggleDetails",
  "116;5u": "cycleThinking",
  "98;5u": "background",
  "99;5u": "cancel",
  "13;5u": "sendNow",
  "27;5;13~": "sendNow",
};

const ALT: Record<string, Named> = {
  b: "wordLeft",
  f: "wordRight",
  "\x7f": "deleteWord",
  "\b": "deleteWord",
};

const ESCAPE = String.fromCharCode(27);
const PASTE_START = `${ESCAPE}[200~`;
const PASTE_END = `${ESCAPE}[201~`;
const SEQUENCE = new RegExp(`^${ESCAPE}(?:\\[[0-?]*[ -/]*[@-~]|O.)`);
const UNFINISHED_SEQUENCE = new RegExp(`^${ESCAPE}(?:\\[[0-?]*[ -/]*|O)?$`);
const PLAIN = /^[^\p{Cc}]+/u;

export function createKeyReader() {
  const decoder = new TextDecoder();
  let waiting = "";
  let pasted: string | undefined;

  function readPaste(keys: Key[]) {
    const end = waiting.indexOf(PASTE_END);
    const kept = end < 0 ? partialMarker(waiting) : 0;
    pasted += waiting.slice(0, end < 0 ? waiting.length - kept : end);
    if (end < 0) {
      waiting = waiting.slice(waiting.length - kept);
      return false;
    }
    const text = printable(pasted!);
    if (text) keys.push({ name: "text", text, isPasted: true });
    pasted = undefined;
    waiting = waiting.slice(end + PASTE_END.length);
    return true;
  }

  function readAlt(keys: Key[]) {
    const after = waiting.slice(1);
    if (UNFINISHED_SEQUENCE.test(after)) return false;
    const pressed = SEQUENCE.exec(after)?.[0] ?? String.fromCodePoint(after.codePointAt(0)!);
    const name = ALT[pressed];
    if (name) keys.push({ name });
    waiting = after.slice(pressed.length);
    return true;
  }

  function readNext(keys: Key[]) {
    if (pasted !== undefined) return readPaste(keys);
    if (waiting.startsWith(PASTE_START)) {
      pasted = "";
      waiting = waiting.slice(PASTE_START.length);
      return true;
    }
    const sequence = SEQUENCE.exec(waiting)?.[0];
    if (sequence) {
      const name = SEQUENCES[sequence.slice(2)];
      if (name) keys.push({ name });
      waiting = waiting.slice(sequence.length);
      return true;
    }
    if (UNFINISHED_SEQUENCE.test(waiting)) return false;
    if (waiting.startsWith(ESCAPE) && waiting.length > 1 && waiting[1] !== "\x03") return readAlt(keys);
    const plain = PLAIN.exec(waiting)?.[0];
    const name = CONTROLS[waiting[0]!] ?? (waiting[0] === ESCAPE ? "escape" : undefined);
    if (plain) keys.push({ name: "text", text: plain });
    else if (name) keys.push({ name });
    waiting = waiting.slice(plain?.length ?? 1);
    return true;
  }

  return {
    read(chunk: Uint8Array) {
      waiting += decoder.decode(chunk, { stream: true });
      const keys: Key[] = [];
      while (waiting && readNext(keys));
      return keys;
    },
    isUnfinished: () => pasted === undefined && waiting.startsWith("\x1b"),
    flush(): Key[] {
      const wasEscape = waiting === ESCAPE || waiting === ESCAPE + ESCAPE;
      waiting = "";
      return wasEscape ? [{ name: "escape" }] : [];
    },
  };
}

function partialMarker(text: string) {
  for (let length = PASTE_END.length - 1; length > 0; length--) {
    if (text.endsWith(PASTE_END.slice(0, length))) return length;
  }
  return 0;
}

function printable(text: string) {
  return Bun.stripANSI(text)
    .replace(/\r\n?/g, "\n")
    .replace(/\p{Cc}/gu, (control) => (control === "\n" || control === "\t" ? control : ""));
}
