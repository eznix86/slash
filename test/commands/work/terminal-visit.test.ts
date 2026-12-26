import { expect, jest, test } from "bun:test";
import type { Conversation } from "~/agent/conversation.ts";
import type { VisitFrame, VisitStep } from "~/agent/terminals/visit.ts";
import { visitTerminal } from "~/commands/work/terminal-visit.ts";
import type { Terminal } from "~/console/terminal.ts";
import { until } from "~test/support/background.ts";

type Watch = () => Promise<VisitFrame>;

const never = () => Promise.withResolvers<never>().promise;

const entered = async (): Promise<VisitFrame> => ({ kind: "entered", name: "t1", output: "first" });

function visit(
  watch: Watch,
  { leave = async (): Promise<VisitFrame> => ({ kind: "left" }), enter = entered, isSlow = false } = {},
) {
  const steps: VisitStep[] = [];
  const notes: string[] = [];
  const flushed: (() => void)[] = [];
  let screen = "";
  let press = (_keys: string) => {};
  const terminal = {
    lend(onInput: (keys: Uint8Array) => void) {
      press = (keys) => onInput(Buffer.from(keys));
      screen += "LENT";
      return { [Symbol.dispose]: () => void (screen += "GIVEN BACK") };
    },
  };
  const conversation = {
    async visitTerminal(_job: number, step: VisitStep): Promise<VisitFrame> {
      steps.push(step);
      if (step.kind === "enter") return enter();
      if (step.kind === "watch") return watch();
      if (step.kind === "leave") return leave();
      return { kind: "output", output: "" };
    },
  };
  const shown = {
    columns: 80,
    rows: 24,
    write(text: string, done?: () => void) {
      screen += text;
      if (isSlow && done) flushed.push(done);
      else done?.();
      return !isSlow;
    },
    on: () => shown,
    off: () => shown,
  };
  const closing = new AbortController();
  let typedAfter = "";
  const over = visitTerminal(terminal as unknown as Terminal, conversation as unknown as Conversation, 1, {
    closed: closing.signal,
    shown,
  }).then((visited) => {
    notes.push(visited.note);
    typedAfter = Buffer.from(visited.typedAfter).toString();
  });
  const typed = () =>
    steps.flatMap((step) => (step.kind === "type" ? Buffer.from(step.keys, "base64").toString() : [])).join("");
  return {
    over,
    steps,
    notes,
    flushed,
    typed,
    typedAfter: () => typedAfter,
    closeViews: () => closing.abort(),
    screen: () => screen,
    press: (keys: string) => press(keys),
    shows: (text: string) => until(() => screen.includes(text) || undefined),
  };
}

const once = (frame: VisitFrame): Watch => {
  let isTold = false;
  return async () => {
    if (isTold) return never();
    isTold = true;
    return frame;
  };
};

test.each([
  [{ kind: "ended", output: "bye", how: "exit 0" }, "t1 has ended · enter goes back", "The program ended · exit 0"],
  [{ kind: "closed" }, "t1 was closed · enter goes back", "The terminal was closed. Its program was ended"],
  [{ kind: "left" }, "The visit of t1 ended · enter goes back", "Left the terminal. Its program goes on"],
] as const)("after %j what is typed is dropped until enter", async (frame, line, note) => {
  const run = visit(once(frame));
  await run.shows(line);
  run.press("hunter2");
  run.press("\x1d");
  expect(run.notes).toEqual([]);
  run.press("\r");
  await run.over;
  expect(run.notes).toEqual([note]);
  expect(run.typed()).toBe("");
});

test("a task that stops answering during a visit still waits for enter", async () => {
  const run = visit(() => Promise.reject(new Error("The connection closed")));
  await run.shows("t1 does not respond · enter goes back");
  run.press("\r");
  await run.over;
  expect(run.notes).toEqual(["Left the terminal. It does not respond"]);
});

test("ctrl+] leaves also when the task answers nothing more", async () => {
  const run = visit(never, { leave: never });
  await run.shows("first");
  run.press("\x1d");
  await run.over;
  expect(run.notes).toEqual(["Left the terminal. It does not respond"]);
}, 15_000);

test("ctrl+] inside pasted text is text", async () => {
  const run = visit(never);
  await run.shows("first");
  run.press("\x1b[200~a\x1d\x1b[2");
  run.press("01~b");
  expect(run.notes).toEqual([]);
  run.press("c\x1d");
  await run.over;
  expect(run.typed()).toBe("\x1b[200~a\x1d\x1b[201~bc");
  expect(run.notes).toEqual(["Left the terminal. Its program goes on"]);
});

test("the next output is asked for only when the screen has taken the last one", async () => {
  const run = visit(async () => ({ kind: "output", output: "flood" }), { isSlow: true });
  const watched = () => run.steps.filter((step) => step.kind === "watch").length;
  await run.shows("flood");
  await Bun.sleep(100);
  expect(watched()).toBe(1);
  run.flushed.shift()?.();
  await until(() => watched() === 2 || undefined);
  run.press("\x1d");
  await run.over;
});

test("leaving puts the modes of the user's screen back", async () => {
  const run = visit(never);
  await run.shows("first");
  run.press("\x1d");
  await run.over;
  for (const mode of ["\x1b[0 q", "\x1b[?5l", "\x1b[4l", "\x1b[?2048l", "\x1b[?1049l"]) {
    expect(run.screen()).toContain(mode);
  }
});

test("the keyboard is given back after the modes of the screen", async () => {
  const run = visit(never);
  await run.shows("first");
  run.press("\x1d");
  await run.over;
  expect(run.screen().indexOf("LENT")).toBeLessThan(run.screen().indexOf("first"));
  expect(run.screen().indexOf("\x1b[?1049l")).toBeLessThan(run.screen().indexOf("GIVEN BACK"));
});

test("an enter that is not answered in time is taken back", async () => {
  jest.useFakeTimers();
  try {
    const run = visit(never, { enter: never });
    const failed = run.over.catch((error: Error) => error.message);
    jest.advanceTimersByTime(15_000);
    expect(await failed).toBe("No answer in time");
    expect(run.steps.map((step) => step.kind)).toEqual(["enter", "leave"]);
  } finally {
    jest.useRealTimers();
  }
});

test("a refused enter takes nothing back from the visitor who is there", async () => {
  const run = visit(never, { enter: () => Promise.reject(new Error("Another screen is in this terminal")) });
  expect(await run.over.catch((error: Error) => error.message)).toBe("Another screen is in this terminal");
  expect(run.steps.map((step) => step.kind)).toEqual(["enter"]);
});

test("what is typed after ctrl+] is kept for the list, also while the visit is being left", async () => {
  const left = Promise.withResolvers<VisitFrame>();
  const run = visit(never, { leave: () => left.promise });
  await run.shows("first");
  run.press("ab\x1d\x1b[B");
  run.press("x");
  left.resolve({ kind: "left" });
  await run.over;
  expect(run.typed()).toBe("ab");
  expect(run.typedAfter()).toBe("\x1b[Bx");
});

test("after the program ended only what follows enter is kept", async () => {
  const run = visit(once({ kind: "ended", output: "", how: "exit 0" }));
  await run.shows("enter goes back");
  run.press("secret\x1b[200~pasted\r\x1b[201~\rx");
  await run.over;
  expect(run.typedAfter()).toBe("x");
});

test("keys typed while the terminal is being entered reach its program", async () => {
  const entering = Promise.withResolvers<VisitFrame>();
  const run = visit(never, { enter: () => entering.promise });
  run.press("Ada\r");
  expect(run.typed()).toBe("");
  entering.resolve({ kind: "entered", name: "t1", output: "first" });
  await run.shows("first");
  await until(() => run.typed() === "Ada\r" || undefined);
  run.press("\x1d");
  await run.over;
});

test("closed views give the screen and the keyboard back at once", async () => {
  const run = visit(never, { leave: never });
  await run.shows("first");
  run.closeViews();
  expect(run.screen()).toContain("\x1b[?1049l");
  expect(run.screen()).toEndWith("GIVEN BACK");
  await run.over;
}, 15_000);
