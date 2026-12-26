import { type Changes, endOf, type TerminalState } from "~/agent/terminals/live.ts";
import { createTypedPieces } from "~/agent/terminals/typed-pieces.ts";
import type { VisitFrame, VisitStep } from "~/agent/terminals/visit.ts";
import type { ScreenSize, VirtualScreen } from "~/console/rendering/virtual-screen.ts";

const LOOK_AGAIN_MS = 50;
const WATCH_MS = 1000;
const VISITOR_GONE_MS = 10_000;
const MOST_PENDING = 1_000_000;
const ENDS_A_LINE = new RegExp(String.raw`[\r\n\x03]$`);

type Visitor = { pending: string; before: ScreenSize; typed: string | undefined; gone?: Timer };

type Visited = {
  name: string;
  screen: VirtualScreen;
  state: () => TerminalState;
  changes: Changes;
  resize: (size: ScreenSize) => void;
  write: (bytes: Uint8Array) => void;
  turn: <Result>(work: () => Promise<Result>) => Promise<Result>;
  entered: () => void;
  pressed: () => void;
  left: (typing: { hasEndedTheLine: boolean }) => void;
};

export function createVisiting(visited: Visited) {
  const { name, screen, state, changes, resize, write, turn } = visited;
  const pieces = createTypedPieces();
  let visitor: Visitor | undefined;
  let wanted: symbol | undefined;
  let visitsWithTyping = 0;
  let isClosed = false;

  async function free(signal?: AbortSignal) {
    while (visitor) {
      signal?.throwIfAborted();
      await changes.within(LOOK_AGAIN_MS);
    }
  }

  function leave() {
    wanted = undefined;
    const leaving = visitor;
    if (!leaving) return;
    clearTimeout(leaving.gone);
    visitor = undefined;
    resize(leaving.before);
    if (leaving.typed !== undefined) {
      visitsWithTyping++;
      visited.left({ hasEndedTheLine: ENDS_A_LINE.test(leaving.typed) });
    }
    changes.notify();
  }

  function stayed(present: Visitor) {
    clearTimeout(present.gone);
    present.gone = setTimeout(leave, VISITOR_GONE_MS);
  }

  const gone = (): VisitFrame => ({ kind: isClosed ? "closed" : "left" });

  function frame(): VisitFrame {
    if (!visitor) return gone();
    const output = visitor.pending;
    visitor.pending = "";
    const now = state();
    return now.kind === "ended" ? { kind: "ended", output, how: endOf(now.exit) } : { kind: "output", output };
  }

  async function watch() {
    const until = performance.now() + WATCH_MS;
    while (visitor && !visitor.pending && state().kind === "running" && performance.now() < until) {
      await changes.within(until - performance.now());
    }
    return frame();
  }

  function refuseSecondVisitor() {
    if (state().kind === "ended") throw new Error("The program has ended");
    if (visitor) throw new Error("Another screen is in this terminal");
  }

  async function enter(size: ScreenSize): Promise<VisitFrame> {
    refuseSecondVisitor();
    const mine = Symbol();
    wanted = mine;
    return turn(async () => {
      if (wanted !== mine) return gone();
      refuseSecondVisitor();
      visitor = { pending: "", before: screen.size(), typed: undefined };
      visited.entered();
      stayed(visitor);
      resize(size);
      return { kind: "entered", name, output: screen.paint() };
    });
  }

  async function visit(step: VisitStep): Promise<VisitFrame> {
    if (step.kind === "enter") return enter({ columns: step.columns, rows: step.rows });
    if (step.kind === "leave") {
      leave();
      return gone();
    }
    if (!visitor) return gone();
    stayed(visitor);
    switch (step.kind) {
      case "watch":
        return watch();
      case "type": {
        const keys = Buffer.from(step.keys, "base64");
        visitor.typed = keys.toString("latin1");
        pieces.add(keys);
        visited.pressed();
        write(keys);
        return { kind: "output", output: "" };
      }
      case "resize":
        resize({ columns: step.columns, rows: step.rows });
        return { kind: "output", output: "" };
    }
  }

  return {
    visit,
    free,
    visits: () => visitsWithTyping,
    masked: pieces.masked,
    show(output: string) {
      if (!visitor) return;
      visitor.pending += output;
      if (visitor.pending.length > MOST_PENDING) visitor.pending = screen.paint();
    },
    close() {
      isClosed = true;
      leave();
    },
  };
}
