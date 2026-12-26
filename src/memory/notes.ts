import { looksSecret } from "~/memory/secret.ts";

export const LIMIT = 8000;

const BYTE_ORDER_MARK = "\uFEFF";
const CUT = `(This file is longer than ${LIMIT} characters: the rest is left out.)`;
const NOT_A_NOTE = /^\s*(#|([-*_])(\s*\2){2,}\s*$|$)/;
const BULLET = /^\s*([-*+]|\d+[.)])\s+/;
const DATE = /\s*\((\d{4}-\d{2}-\d{2})\)$/;

export type Note = { text: string; date?: string; from: number; to: number };

export type Change =
  { kind: "add"; text: string } | { kind: "change"; old: string; text: string } | { kind: "remove"; old: string };

export function notesIn(file: string): Note[] {
  return notesAmong(linesOf(unmarked(file)).map((line) => line.body));
}

export function applied(file: string, change: Change, date: string): string {
  const next = changed(file, change, date);
  if (next.length > LIMIT && next.length > file.length) {
    throw new Error(
      `These notes are full (${LIMIT} characters). Merge or remove notes first. They are now:\n${forInstructions(file)}`,
    );
  }
  return next;
}

export function forInstructions(file: string) {
  const text = file.trim();
  if (text.length <= LIMIT) return text || undefined;
  const end = text.lastIndexOf("\n", LIMIT);
  return `${text.slice(0, end > 0 ? end : LIMIT)}\n${CUT}`;
}

function changed(file: string, change: Change, date: string) {
  const mark = file.slice(0, file.length - unmarked(file).length);
  const lines = linesOf(unmarked(file));
  const eol = lines.findLast((line) => line.end)?.end ?? "\n";
  const notes = notesAmong(lines.map((line) => line.body));
  const written = () => mark + lines.map((line) => line.body + (line.end || eol)).join("");
  const dated = (text: string) => `- ${text} (${date})`;
  const replace = (note: Note, ...by: string[]) => {
    const end = lines[note.to - 1]!.end;
    lines.splice(note.from, note.to - note.from, ...by.map((body) => ({ body, end })));
    return written();
  };
  switch (change.kind) {
    case "add": {
      const text = accepted(change.text, date);
      if (twinOf(notes, change.text, text)) return file;
      lines.push({ body: dated(text), end: eol });
      return written();
    }
    case "change": {
      const text = accepted(change.text, date);
      const old = found(notes, change.old);
      const twin = twinOf(notes, change.text, text);
      if (old) return twin && twin !== old ? replace(old) : replace(old, dated(text));
      if (twin) return file;
      throw missing(file);
    }
    case "remove": {
      const old = found(notes, change.old);
      if (!old) throw missing(file);
      return replace(old);
    }
  }
}

const unmarked = (file: string) => (file.startsWith(BYTE_ORDER_MARK) ? file.slice(1) : file);

function linesOf(text: string) {
  return (text.match(/[^\n]*\n|[^\n]+$/g) ?? []).map((line) => {
    const end = /\r?\n$/.exec(line)?.[0] ?? "";
    return { body: line.slice(0, line.length - end.length), end };
  });
}

function notesAmong(lines: string[]) {
  const notes: Note[] = [];
  let open: { from: number; indent: number; parts: string[] } | undefined;
  const close = (to: number) => {
    if (!open) return;
    const whole = open.parts.join(" ");
    notes.push({ text: whole.replace(DATE, ""), date: DATE.exec(whole)?.[1], from: open.from, to });
    open = undefined;
  };
  lines.forEach((line, at) => {
    const indent = line.length - line.trimStart().length;
    if (open && line.trim() && indent > open.indent) return void open.parts.push(line.trim());
    close(at);
    if (!NOT_A_NOTE.test(line)) open = { from: at, indent, parts: [line.replace(BULLET, "").trim()] };
  });
  close(lines.length);
  return notes;
}

const oneLine = (text: string) => text.replace(/\s*[\r\n]+\s*/g, " ").trim();

function named(notes: Note[], text: string) {
  return (
    notes.find((note) => note.text === text) ?? notes.find((note) => note.text.toLowerCase() === text.toLowerCase())
  );
}

function found(notes: Note[], asked: string) {
  const line = oneLine(asked);
  const bare = line.replace(BULLET, "");
  for (const form of [line, line.replace(DATE, ""), bare, bare.replace(DATE, "")]) {
    const note = named(notes, form);
    if (note) return note;
  }
  return undefined;
}

function twinOf(notes: Note[], asked: string, stored: string) {
  return named(notes, oneLine(asked)) ?? named(notes, stored);
}

function accepted(text: string, today: string) {
  const bare = oneLine(text).replace(BULLET, "");
  const note = bare.endsWith(`(${today})`) ? bare.replace(DATE, "") : bare;
  if (!note) throw new Error("A note needs text");
  if (looksSecret(note)) {
    throw new Error(
      "That looks like a password, key or token, and memory never keeps those. " +
        "Say where it is kept instead, such as a path or the name of an env var.",
    );
  }
  return note;
}

function missing(file: string) {
  return new Error(`There is no such note here. The notes are:\n${forInstructions(file) ?? "(none)"}`);
}
