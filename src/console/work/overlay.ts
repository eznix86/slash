import type { Keyboard } from "~/console/prompts/keyboard.ts";
import type { Key } from "~/console/prompts/keys.ts";
import { HIDE_CURSOR, synchronized } from "~/console/rendering/escapes.ts";
import { redraw } from "~/console/rendering/redraw.ts";
import { type Row, toRows } from "~/console/rendering/rows.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import type { Move, Page, PageSize, Visit } from "~/console/work/page.ts";
import { restoreOnExit } from "~/support/restore-on-exit.ts";

const OTHER_SCREEN = "\x1b[?1049h";
const MAIN_SCREEN = "\x1b[?1049l";
const FROM_THE_TOP = "\x1b[H\x1b[2J";
const RESTS_AFTER_MS = 100;

export type OverlayOptions = {
  keyboard: Keyboard;
  palette: Palette;
  write: (frame: string) => void;
  size: () => PageSize;
  resizes: NodeJS.WriteStream;
  leaveMain: () => Disposable;
  news: () => string | undefined;
  left: () => void;
};

type Open = {
  stack: { page: Page; opened: Disposable }[];
  details: { shown: boolean };
  drawn: Row[];
  columns: number;
  visiting?: AbortController;
  resources: DisposableStack;
  closed: PromiseWithResolvers<void>;
};

export function createOverlay(options: OverlayOptions) {
  const { keyboard, palette, write, size, resizes, leaveMain, news, left } = options;
  let open: Open | undefined;
  let resting: Timer | undefined;

  function paint() {
    if (!open || open.visiting) return;
    const top = open.stack.at(-1);
    if (!top) return;
    const screen = size();
    const lines = top.page.lines(screen);
    const said = news();
    if (said) lines.splice(-1, 0, palette.text(said));
    const rows = lines.flatMap((line) => (line ? toRows(line, screen.columns) : [{ text: "", continued: false }]));
    const frame = redraw(open.drawn, rows.slice(-screen.rows), screen);
    open.drawn = frame.drawn;
    if (frame.output) write(synchronized(frame.output));
  }

  function clearScreen() {
    if (!open || open.visiting) return;
    open.drawn = [];
    write(FROM_THE_TOP);
  }

  function resized() {
    if (!open) return;
    const { columns } = size();
    if (columns !== open.columns) {
      clearTimeout(resting);
      resting = setTimeout(rewrap, RESTS_AFTER_MS);
    }
    open.columns = columns;
    clearScreen();
    paint();
  }

  function rewrap() {
    open?.stack.at(-1)?.page.redraw?.();
    clearScreen();
    paint();
  }

  function push(page: Page) {
    if (!open) return;
    const opened = page.open({ repaint: paint, move: take, size, details: open.details });
    open.stack.push({ page, opened });
    clearScreen();
    paint();
  }

  function pop() {
    if (!open) return;
    open.stack.pop()?.opened[Symbol.dispose]();
    if (open.stack.length === 0) return close();
    open.stack.at(-1)!.page.redraw?.();
    clearScreen();
    paint();
  }

  function takeScreen() {
    write(OTHER_SCREEN);
    write(HIDE_CURSOR);
  }

  function lendScreen(visit: Visit) {
    const lending = open;
    if (!lending || lending.visiting) return;
    const visiting = new AbortController();
    lending.visiting = visiting;
    void visit(visiting.signal).then((typedAfter) => {
      if (open !== lending) return;
      lending.visiting = undefined;
      takeScreen();
      lending.stack.at(-1)?.page.redraw?.();
      clearScreen();
      paint();
      keyboard.read(typedAfter);
    });
  }

  function take(move: Move) {
    switch (move.kind) {
      case "back":
        return pop();
      case "leave":
        return close();
      case "push":
        return push(move.page);
      case "visit":
        return lendScreen(move.visit);
      default:
        return move satisfies never;
    }
  }

  function close() {
    if (!open) return;
    const closing = open;
    clearTimeout(resting);
    closing.visiting?.abort();
    for (const { opened } of closing.stack.toReversed()) opened[Symbol.dispose]();
    open = undefined;
    closing.resources.dispose();
    left();
    closing.closed.resolve();
  }

  function press(key: Key) {
    if (!open) return;
    if (key.name === "cancel" || key.name === "background") return close();
    if (key.name === "toggleDetails") {
      if (open.stack.at(-1)!.page.closesOnDetails) return pop();
      open.details.shown = !open.details.shown;
      open.stack.at(-1)?.page.redraw?.();
      clearScreen();
      return paint();
    }
    const top = open.stack.at(-1)!.page;
    if (key.name === "escape" && !top.takesEscape) return pop();
    top.press(key);
  }

  function receive(keys: Key[]) {
    for (const [at, key] of keys.entries()) {
      if (key.name === "suspend" || key.name === "quit") {
        close();
        return keys.slice(at);
      }
      press(key);
      if (!open) break;
    }
    return [];
  }

  function enter() {
    const resources = new DisposableStack();
    resources.use(keyboard.hold());
    resources.use(leaveMain());
    takeScreen();
    resources.use(restoreOnExit(() => write(MAIN_SCREEN + HIDE_CURSOR)));
    resizes.on("resize", resized);
    resources.defer(() => void resizes.off("resize", resized));
    open = {
      stack: [],
      details: { shown: false },
      drawn: [],
      columns: size().columns,
      resources,
      closed: Promise.withResolvers(),
    };
  }

  return {
    paint,
    close,
    isOpen: () => open !== undefined,
    closed: () => open?.closed.promise ?? Promise.resolve(),
    open(page: Page) {
      if (open) return push(page);
      enter();
      push(page);
      open!.resources.use(keyboard.capture(receive, { keepsTyped: page.keepsTyped }));
    },
  };
}

export type Overlay = ReturnType<typeof createOverlay>;
