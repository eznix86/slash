import { createTerminalChanges, type TerminalState } from "~/agent/terminals/live.ts";
import { type PtyOptions, startPty } from "~/agent/terminals/pty.ts";
import { startingLine } from "~/agent/terminals/shell-lines.ts";
import { createTyping } from "~/agent/terminals/typing.ts";
import { createVisiting } from "~/agent/terminals/visiting.ts";
import { createWaiting, type Mark } from "~/agent/terminals/waiting.ts";
import { createVirtualScreen, type ScreenSize } from "~/console/rendering/virtual-screen.ts";

export type SessionOptions = Omit<PtyOptions, "onOutput"> & {
  name: string;
  ended: () => void;
  userTyped: () => void;
};

export function createSession({ name, ended, userTyped, ...options }: SessionOptions) {
  let running: TerminalState = { kind: "running" };
  const state = () => running;
  const changes = createTerminalChanges();
  const screen = createVirtualScreen(options.size, (reply) => pty.write(reply));
  const waiting = createWaiting({ screen, state, changes });
  const started: Mark = { outputs: 0, at: performance.now() };
  const pty = startPty({
    ...options,
    onOutput(chunk) {
      const shown = screen.write(chunk);
      waiting.heard();
      visiting.show(shown);
      changes.notify();
    },
  });
  const over = pty.ended.then((exit) => {
    running = { kind: "ended", exit };
    changes.notify();
    ended();
  });
  const typing = createTyping({
    pty,
    screen,
    state,
    waiting,
    line: startingLine(options.line, options.cwd),
    visitorGone: (signal) => visiting.free(signal),
  });
  const visiting = createVisiting({
    name,
    screen,
    state,
    changes,
    turn: typing.turn,
    write: pty.write,
    resize(size: ScreenSize) {
      screen.resize(size);
      pty.resize(size);
    },
    entered: typing.touched,
    pressed: typing.userPressed,
    left(how) {
      typing.userLeft(how);
      userTyped();
    },
  });

  return {
    screen,
    started,
    state,
    mark: waiting.mark,
    occurrences: waiting.occurrences,
    settle: waiting.settle,
    press: typing.press,
    line: typing.line,
    touches: typing.touches,
    front: pty.front,
    hidesTyping: pty.hidesTyping,
    visit: visiting.visit,
    visits: visiting.visits,
    free: visiting.free,
    masked: visiting.masked,
    async end() {
      visiting.close();
      pty.end();
      await over;
    },
  };
}

export type Session = ReturnType<typeof createSession>;
