const FIXED: Record<string, string> = {
  enter: "\r",
  tab: "\t",
  esc: "\x1b",
  backspace: "\x7f",
  delete: "\x1b[3~",
  space: " ",
  pageup: "\x1b[5~",
  pagedown: "\x1b[6~",
  "shift+tab": "\x1b[Z",
};

const CURSOR: Record<string, string> = { up: "A", down: "B", right: "C", left: "D", home: "H", end: "F" };

const CONTROL = /^ctrl\+([a-z])$/;

export const KEY_NAMES = [...Object.keys(FIXED), ...Object.keys(CURSOR), "ctrl+a to ctrl+z"].join(", ");

export function bytesOfKey(name: string, { usesApplicationCursor }: { usesApplicationCursor: boolean }) {
  const key = name.toLowerCase();
  const letter = CONTROL.exec(key)?.[1];
  if (letter) return String.fromCharCode(letter.charCodeAt(0) - 96);
  const cursor = CURSOR[key];
  if (cursor) return `${usesApplicationCursor ? "\x1bO" : "\x1b["}${cursor}`;
  const fixed = FIXED[key];
  if (fixed === undefined) throw new Error(`Unknown key: ${name}. The keys are ${KEY_NAMES}`);
  return fixed;
}
