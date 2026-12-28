import { QUIET_MS } from "~/console/question-words.ts";
import { flushInput, isForeground } from "~/support/foreground.ts";
import { pressCtrlC } from "~/support/interrupt.ts";

const CTRL_C = 0x03;
const PASTE_WAIT_MS = 100;

export type LineReader = {
  ready: () => void;
  line: (typed: string | undefined) => "again" | "taken";
  returned: () => void;
};

export type LineInput = {
  stdin: NodeJS.ReadStream;
  attach: () => void;
  detach: () => void;
  raw: () => void;
  cooked: () => void;
};

type State =
  | { kind: "draining"; timer: Timer }
  | { kind: "asking"; typed: string }
  | { kind: "holding"; timer: Timer }
  | { kind: "away" }
  | { kind: "closed" };

const isHere = () => isForeground() !== false;

export function readLinesFrom(reader: LineReader, input: LineInput) {
  let state: State = { kind: "away" };
  const decoder = new TextDecoder();

  function enter(next: State) {
    if (state.kind === "draining" || state.kind === "holding") clearTimeout(state.timer);
    state = next;
  }

  function leave() {
    enter({ kind: "away" });
    input.detach();
  }

  function drain() {
    if (!isHere()) return leave();
    input.raw();
    enter({ kind: "draining", timer: setTimeout(cook, QUIET_MS) });
  }

  function cook() {
    if (!isHere()) return leave();
    input.cooked();
    flushInput();
    enter({ kind: "asking", typed: "" });
    reader.ready();
  }

  function hold(typed: string) {
    input.raw();
    enter({ kind: "holding", timer: setTimeout(deliver, PASTE_WAIT_MS, typed) });
  }

  function deliver(typed: string | undefined) {
    if (reader.line(typed) === "again" && state.kind !== "closed") drain();
  }

  function comeBack() {
    input.attach();
    reader.returned();
    drain();
  }

  function ended() {
    deliver(undefined);
  }

  return {
    start() {
      if (input.stdin.readableEnded) return queueMicrotask(ended);
      input.stdin.on("end", ended);
      if (!isHere()) return leave();
      input.attach();
      drain();
    },
    read(chunk: Uint8Array) {
      switch (state.kind) {
        case "asking": {
          const typed = state.typed + decoder.decode(chunk, { stream: true });
          const end = typed.indexOf("\n");
          if (end < 0) return void (state.typed = typed);
          return end < typed.length - 1 ? drain() : hold(typed.slice(0, end));
        }
        case "draining":
        case "holding":
          return chunk.includes(CTRL_C) ? pressCtrlC(0) : drain();
        case "away":
        case "closed":
          return;
        default:
          return state satisfies never;
      }
    },
    check() {
      if (state.kind === "away") return void (isHere() && comeBack());
      if (!isHere()) leave();
    },
    resumed() {
      if (isHere()) return comeBack();
      leave();
    },
    isCooked: () => state.kind === "asking",
    close() {
      enter({ kind: "closed" });
      input.stdin.off("end", ended);
    },
  };
}
