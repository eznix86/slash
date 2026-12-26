import type { Input } from "~/console/prompts/input.ts";
import type { Key } from "~/console/prompts/keys.ts";
import { draftText, editDraft, sendable } from "~/console/prompts/message.ts";
import { cut } from "~/console/rendering/cut.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import { toRows } from "~/console/rendering/rows.ts";
import { flatten } from "~/console/rendering/one-line.ts";
import { asTyped, shellLineIn } from "~/support/user-command.ts";

const HELP = "enter send · tab send after the answer · esc close";
const SHELL_HELP = "enter run · esc close";
const QUEUED = " · queued";
const RUNNING = " · running";

export type SendMode = "steer" | "followUp";

export type Send = (text: string, mode: SendMode) => void;

type State =
  | { kind: "off" }
  | { kind: "ready"; send: Send }
  | { kind: "drafting"; send: Send; input: Input; closed: PromiseWithResolvers<void> };

export type SteeringOptions = { palette: Palette; repaint: () => void };

export function createSteering({ palette, repaint }: SteeringOptions) {
  let state: State = { kind: "off" };
  let queued: string[] = [];
  let beside: string[] = [];
  let runs = 0;
  let unsent = "";
  let kept: string | undefined;

  function drafting(send: Send, text: string): State {
    return { kind: "drafting", send, input: { before: text, after: "" }, closed: Promise.withResolvers() };
  }

  function shut(next: Send | undefined) {
    const last = state;
    state = next ? { kind: "ready", send: next } : { kind: "off" };
    if (last.kind === "drafting") last.closed.resolve();
    repaint();
  }

  function draft(key: Key, open: Extract<State, { kind: "drafting" }>) {
    switch (key.name) {
      case "cancel":
        return false;
      case "escape":
      case "endOfInput":
        shut(open.send);
        return true;
      case "enter":
      case "tab": {
        const text = sendable(open.input.before + open.input.after);
        if (text) open.send(text, key.name === "tab" ? "followUp" : "steer");
        shut(open.send);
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
    accept(send: Send) {
      state = kept === undefined ? { kind: "ready", send } : drafting(send, kept);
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
      if (key.name !== "text" || key.isPasted || !/^[/!]/.test(key.text)) return false;
      state = drafting(state.send, key.text.replace(/^\//, ""));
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
    showQueued(texts: string[]) {
      queued = texts;
    },
    taken(text: string) {
      const at = queued.indexOf(text);
      if (at >= 0) queued = queued.toSpliced(at, 1);
    },
    isQueued: (text: string) => queued.includes(text),
    showBeside(commands: string[]) {
      beside = commands;
      repaint();
    },
    isShown: () => state.kind === "drafting" || queued.length > 0 || beside.length > 0,
    rows(columns: number, height: number) {
      const input = state.kind === "drafting" ? state.input : undefined;
      const isShellLine = input !== undefined && shellLineIn(input.before + input.after) !== undefined;
      const help = input && height > 1 ? [palette.dim(cut(isShellLine ? SHELL_HELP : HELP, columns))] : [];
      const room = Math.max(0, height - help.length - (input ? 1 : 0));
      const marked = (text: string, mark: string) => palette.dim(`${cut(text, columns - mark.length)}${mark}`);
      const listed = [
        ...beside.map((command) => marked(asTyped(flatten(command)), RUNNING)),
        ...queued.map((text) => marked(`› ${text}`, QUEUED)),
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
