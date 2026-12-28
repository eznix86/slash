import { editInput, emptyInput, type Input } from "~/console/prompts/input.ts";
import type { Key } from "~/console/prompts/keys.ts";
import type { Prompt } from "~/console/prompts/prompt.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import { cut } from "~/console/rendering/cut.ts";
import { keyed } from "~/console/rendering/key-names.ts";
import { joinRows, toRows } from "~/console/rendering/rows.ts";
import { gap, nothingAround } from "~/console/rendering/spacing.ts";
import { shellLineIn } from "~/support/user-command.ts";

const PLACEHOLDER = "Ask anything";
const SHELL_HINT = "enter run in your shell";
const ROWS_AROUND_MESSAGE = 3;
const CURSOR_ON = "\x1b[7m";
const CURSOR_OFF = "\x1b[27m";
const graphemes = new Intl.Segmenter();

export function sentMessage(text: string, palette: Palette) {
  return text
    .split("\n")
    .map((line, index) => `${index === 0 ? `${palette.accent("›")} ` : "  "}${palette.text(line)}`)
    .join("\n");
}

export type Draft = { input: Input };

export type LeaveKey = "Esc" | "Enter" | "Ctrl+D";

export type MessageQuestion = {
  draft?: Draft;
  above?: () => string | undefined;
  leaveWarning?: (key: LeaveKey, sent: string) => string | undefined;
  down?: () => boolean;
  follows?: boolean;
  around?: () => number;
  isExit?: (sent: string) => boolean;
  refusal?: (sent: string) => { text: string; sendsAgain: boolean } | undefined;
  end?: { line: string; sends: string };
};

export function messagePrompt(palette: Palette, rows: () => number, question: MessageQuestion = {}): Prompt<string> {
  const {
    draft = { input: emptyInput },
    above,
    leaveWarning,
    down,
    isExit,
    refusal,
    follows,
    end,
    around = nothingAround,
  } = question;
  let isOnEnd = false;
  const apart = () => (follows ? gap(rows()) : []);
  let warned: string | undefined;
  let refused: { line: string; text: string } | undefined;

  function asked(key: LeaveKey, sent: string) {
    const warning = leaveWarning?.(key, sent);
    if (warning === undefined || warning === warned) return { answer: sent };
    warned = warning;
    return undefined;
  }

  function entered(before: typeof refused) {
    const sent = sendable(draft.input.before + draft.input.after);
    if (isExit?.(sent)) return asked("Enter", "");
    const found = refusal?.(sent);
    if (!found || (found.sendsAgain && before?.line === sent)) return asked("Enter", sent);
    refused = { line: sent, text: found.text };
    return undefined;
  }

  function statusLines(columns: number) {
    if (refused) return [keyed(refused.text, palette, palette.text)];
    if (warned) return [keyed(cut(warned, columns), palette, palette.text)];
    const note = above?.();
    return note ? [keyed(cut(note, columns), palette)] : [];
  }

  function endLines(columns: number) {
    if (!end) return [];
    if (!isOnEnd) return [palette.dim(cut(end.line, columns))];
    return [keyed(cut(`› ${end.line} · enter opens`, columns), palette, palette.strong)];
  }

  function over(columns: number) {
    const shown = endLines(columns);
    return shown.length === 0 ? apart() : [...shown, ...gap(rows())];
  }

  function pressOnEnd(key: Key) {
    if (key.name === "enter") return { answer: end!.sends };
    isOnEnd = key.name === "down" && !down?.();
    return undefined;
  }

  return {
    takesEscape: true,
    lines(columns) {
      const typed = draftText(
        draft.input,
        palette,
        columns,
        rows() - ROWS_AROUND_MESSAGE - around() - over(columns).length,
        PLACEHOLDER,
      );
      const isShellLine = shellLineIn(draft.input.before + draft.input.after) !== undefined;
      const hint = isShellLine ? [keyed(cut(SHELL_HINT, columns), palette)] : [];
      return [...over(columns), ...statusLines(columns), typed, ...hint];
    },
    press(key) {
      const before = refused;
      refused = undefined;
      const isEmpty = !draft.input.before && !draft.input.after;
      if (isOnEnd && ["enter", "down", "up", "escape"].includes(key.name)) return pressOnEnd(key);
      isOnEnd = false;
      if (key.name === "down" && isEmpty && end) return void (isOnEnd = true);
      if (key.name === "escape") return asked("Esc", "");
      if (key.name === "endOfInput") return asked("Ctrl+D", "");
      if (key.name === "enter") return entered(before);
      warned = undefined;
      if (key.name === "down" && isEmpty && down?.()) return undefined;
      draft.input = editDraft(draft.input, key);
      return undefined;
    },
    leaves(sent) {
      isOnEnd = false;
      if (!sent) return end ? [palette.dim(end.line)] : [];
      return [...over(Infinity), sentMessage(sent, palette)];
    },
  };
}

export function editDraft(input: Input, key: Key): Input {
  return key.name === "text" ? { before: input.before + key.text, after: input.after } : editInput(input, key);
}

export function draftText(input: Input, palette: Palette, columns: number, height: number, placeholder = "") {
  return aroundCursor(edited(input, palette, placeholder), columns, height);
}

export function sendable(text: string) {
  return text.trim() ? text.replace(/^\s*\n|\s+$/g, "") : "";
}

function edited({ before, after }: Input, palette: Palette, placeholder: string) {
  const [first] = graphemes.segment(after);
  const under = first?.segment ?? "";
  const cursor = (shown: string) => `${CURSOR_ON}${shown}${CURSOR_OFF}`;
  if (!before && !after)
    return `${palette.accent("›")} ${cursor(placeholder.slice(0, 1) || " ")}${palette.dim(placeholder.slice(1))}`;
  const marked = under === "\n" ? `${cursor(" ")}\n` : cursor(under || " ");
  return `${palette.accent("›")} ${before}${marked}${after.slice(under.length)}`.replaceAll("\n", "\n  ");
}

function aroundCursor(text: string, columns: number, height: number) {
  const all = toRows(text, columns);
  const most = Math.max(1, height);
  if (all.length <= most) return text;
  const cursor = all.findIndex((row) => row.text.includes(CURSOR_ON));
  const first = Math.max(0, Math.min(cursor - most + 1, all.length - most));
  return joinRows(all.slice(first, first + most));
}
