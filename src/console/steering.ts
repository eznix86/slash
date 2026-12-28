import type { Input } from "~/console/prompts/input.ts";
import { type Key, typed } from "~/console/prompts/keys.ts";
import { draftText, editDraft, sendable } from "~/console/prompts/message.ts";
import { cut } from "~/console/rendering/cut.ts";
import { keyed } from "~/console/rendering/key-names.ts";
import { keyLines, keyRoom } from "~/console/rendering/key-rows.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import { toRows } from "~/console/rendering/rows.ts";
import { flatten } from "~/console/rendering/one-line.ts";
import { asTyped, shellLineIn } from "~/support/user-command.ts";

const HELP = "enter send · tab send after the answer · esc close";
const SHELL_HELP = "enter run · esc close";
const QUEUED = " · queued";
const RUNNING = " · running";
const SENDS_NOW = `${QUEUED} · enter again sends it now`;
const LEAST_SHOWN_TEXT = 16;

export type SendMode = "steer" | "followUp";

export type Send = (text: string, mode: SendMode) => void;

export type Queued = { text: string; sendsNow: boolean };

type To = { send: Send; sendNow: () => void };

type State =
  | { kind: "off" }
  | { kind: "ready"; to: To }
  | { kind: "drafting"; to: To; input: Input; closed: PromiseWithResolvers<void> };

export type SteeringOptions = { palette: Palette; repaint: () => void; isTypingAhead: () => boolean };

export function createSteering({ palette, repaint, isTypingAhead }: SteeringOptions) {
  let state: State = { kind: "off" };
  let queued: Queued[] = [];
  let beside: string[] = [];
  let runs = 0;
  let unsent = "";
  let kept: string | undefined;

  function drafting(to: To, text: string): State {
    return { kind: "drafting", to, input: { before: text, after: "" }, closed: Promise.withResolvers() };
  }

  function shut(next: To | undefined) {
    const last = state;
    state = next ? { kind: "ready", to: next } : { kind: "off" };
    if (last.kind === "drafting") last.closed.resolve();
    repaint();
  }

  function draft(key: Key, open: Extract<State, { kind: "drafting" }>) {
    switch (key.name) {
      case "cancel":
        return false;
      case "escape":
      case "endOfInput":
        shut(open.to);
        return true;
      case "enter":
      case "tab":
      case "sendNow": {
        const text = sendable(open.input.before + open.input.after);
        if (text) open.to.send(text, key.name === "tab" ? "followUp" : "steer");
        if (key.name === "sendNow" && shellLineIn(text) === undefined) open.to.sendNow();
        shut(open.to);
        return true;
      }
      default:
        open.input = editDraft(open.input, key);
        repaint();
        return true;
    }
  }

  function stop() {
    if (state.kind === "drafting") unsent = sendable(state.input.before + state.input.after);
    shut(undefined);
  }

  return {
    accept(send: Send, sendNow: () => void) {
      const to = { send, sendNow };
      state = kept === undefined ? { kind: "ready", to } : drafting(to, kept);
      kept = undefined;
      unsent = "";
      repaint();
    },
    countRun() {
      runs++;
    },
    press(key: Key, isTypingAhead: boolean) {
      if (state.kind === "drafting") return draft(key, state);
      if (state.kind === "off" || isTypingAhead) return false;
      if (key.name === "enter" || key.name === "sendNow") {
        state.to.sendNow();
        return true;
      }
      const text = typed(key);
      if (text === undefined || !/^[/!]/.test(text)) return false;
      state = drafting(state.to, text.replace(/^\//, ""));
      repaint();
      return true;
    },
    stop,
    close() {
      stop();
      return unsent;
    },
    isDrafting: () => state.kind === "drafting",
    draft: () => (state.kind === "drafting" ? sendable(state.input.before + state.input.after) : ""),
    restore(text: string) {
      kept = text;
    },
    draftClosed: () => (state.kind === "drafting" ? state.closed.promise : Promise.resolve()),
    hint: () => (state.kind === "ready" && runs === 1 ? "/ steer · ! run" : undefined),
    showQueued(messages: Queued[]) {
      queued = messages;
    },
    taken(text: string) {
      const at = queued.findIndex((one) => one.text === text);
      if (at >= 0) queued = queued.toSpliced(at, 1);
    },
    isQueued: (text: string) => queued.some((one) => one.text === text),
    showBeside(commands: string[]) {
      beside = commands;
      repaint();
    },
    isShown: () => state.kind === "drafting" || queued.length > 0 || beside.length > 0,
    rows(columns: number, height: number) {
      const input = state.kind === "drafting" ? state.input : undefined;
      const isShellLine = input !== undefined && shellLineIn(input.before + input.after) !== undefined;
      const most = Math.min(keyRoom(height * 2), height - 1);
      const help =
        input && height > 1
          ? keyLines(isShellLine ? SHELL_HELP : HELP, columns, most).map((line) => keyed(line, palette))
          : [];
      const room = Math.max(0, height - help.length - (input ? 1 : 0));
      const marked = (text: string, mark: string) => {
        const shown = cut(text, columns - mark.length);
        const lead = shown.startsWith("› ")
          ? `${palette.accent("›")}${palette.dim(shown.slice(1))}`
          : palette.dim(shown);
        return `${lead}${keyed(mark, palette)}`;
      };
      const listed = [
        ...beside.map((command) => marked(asTyped(flatten(command)), RUNNING)),
        ...queued.map(({ text, sendsNow }) => {
          const shown = `› ${flatten(text)}`;
          const isRoomy = columns - SENDS_NOW.length >= Math.min(shown.length, LEAST_SHOWN_TEXT);
          return marked(shown, sendsNow && !input && !isTypingAhead() && isRoomy ? SENDS_NOW : QUEUED);
        }),
      ];
      const waiting = listed.slice(Math.max(0, listed.length - room));
      if (!input) return waiting;
      const spare = height - help.length - waiting.length;
      return [
        ...waiting,
        ...toRows(draftText(input, palette, columns, spare), columns).map((row) => row.text),
        ...help,
      ];
    },
  };
}

export type Steering = ReturnType<typeof createSteering>;
