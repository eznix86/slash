import { emptyInput } from "~/console/prompts/input.ts";
import { createKeyReader, type Key } from "~/console/prompts/keys.ts";
import { type LineReader, readLinesFrom } from "~/console/prompts/line-reader.ts";
import { editDraft } from "~/console/prompts/message.ts";
import {
  ASK_BACKGROUND,
  createReplyFilter,
  type Holding,
  type ReplyFilter,
} from "~/console/prompts/terminal-replies.ts";
import { isForeground, keepExitFromResettingTheTerminal } from "~/support/foreground.ts";
import { pressCtrlC } from "~/support/interrupt.ts";
import { restoreOnExit } from "~/support/restore-on-exit.ts";
import { shellLineIn } from "~/support/user-command.ts";

const CARRIAGE_RETURN = 0x0d;
const ESCAPE_WAIT_MS = 50;
const FOREGROUND_CHECK_MS = 200;
const REPLY_PIECE_WAIT_MS = 2000;
const ANSWER_WAIT_MS = 200;
const ANSWER_LIMIT_MS = 500;
const SPLIT_ANSWER_WAIT_MS = 500;
const PASTE_ON = "\x1b[?2004h";
const PASTE_OFF = "\x1b[?2004l";
const EDITING = new Set<Key["name"]>([
  "text",
  "backspace",
  "delete",
  "clear",
  "deleteWord",
  "wordLeft",
  "wordRight",
  "left",
  "right",
  "home",
  "end",
]);

export type TypeAhead = "kept" | "discarded";

export type KeyboardView = {
  toggleDetails: () => void;
  cycleThinking: () => void;
  sendAway: () => void;
  pressed: () => void;
  typedAhead: () => void;
  suspend: () => void;
  resume: () => void;
  steer: (key: Key, isTypingAhead: boolean) => boolean;
  stopPress: (key: "cancel") => boolean;
  isSpent: () => boolean;
};

const STOPPING = new Set<Key["name"]>(["cancel", "escape"]);
const ENDING = new Set<Key["name"]>(["cancel", "suspend", "quit"]);

export function createKeyboard(write: (escape: string) => void, view: KeyboardView) {
  const { stdin } = process;
  let waiting: Key[] = [];
  let reader = createKeyReader();
  let listener: (() => void) | undefined;
  let escape: Timer | undefined;
  let restore: Disposable | undefined;
  let watching: TypeAhead | undefined;
  let check: Timer | undefined;
  let holds = 0;
  let isDraftKept = false;
  let isLent = false;
  let lender: ((keys: Uint8Array) => void) | undefined;
  let captor: ((keys: Key[]) => Key[]) | undefined;
  let replies: ReplyFilter | undefined;
  let question: { answer: Promise<void>; drop: () => void; deadline: number; isAnswered: boolean } | undefined;
  let isReplyBegun = false;
  let held: Promise<void> | undefined;
  let lines: ReturnType<typeof readLinesFrom> | undefined;

  function interruptIfCancelled() {
    if (!waiting.some((key) => key.name === "cancel")) return;
    waiting.length = 0;
    pressCtrlC(process.pid);
  }

  function typedDuringRun(keys: Key[], earlier: Key[]) {
    let isStopping = false;
    for (const key of keys) {
      if (key.name === "cancel" && !view.stopPress(key.name)) isStopping = true;
    }
    if (isStopping) pressCtrlC(0);
    const kept: Key[] = [];
    for (const [at, key] of keys.entries()) {
      if (captor) {
        receive(keys.slice(at));
        break;
      }
      if (view.steer(key, isDraftKept || textTyped([...earlier, ...kept]) !== "")) continue;
      if (watching === "kept" && EDITING.has(key.name)) kept.push(key);
    }
    return kept;
  }

  function detach() {
    restore?.[Symbol.dispose]();
  }

  function enterRawMode() {
    stdin.setRawMode(false);
    if (!lines?.isCooked() && !stdin.readableEnded) stdin.setRawMode(true);
  }

  function continued() {
    if (isLent) return void (lender && enterRawMode());
    detach();
    if (lines) {
      lines.resumed();
      return view.resume();
    }
    if (watching === undefined || isForeground() === true) attach();
    view.resume();
  }

  function attachIfStillInFront() {
    if (lines) return lines.check();
    if (isLent || restore || isForeground() !== true) return;
    attach();
    view.resume();
  }

  function obey(key: Key) {
    switch (key.name) {
      case "toggleDetails":
        view.toggleDetails();
        return true;
      case "cycleThinking":
        view.cycleThinking();
        return true;
      case "background":
        view.sendAway();
        return true;
      case "suspend":
        view.suspend();
        detach();
        process.kill(0, "SIGTSTP");
        return true;
      case "quit":
        process.kill(0, "SIGQUIT");
        return true;
      default:
        return false;
    }
  }

  const isAnswerDue = () => question !== undefined && !question.isAnswered && performance.now() < question.deadline;

  async function answerOrLimit() {
    if (question) await settledWithin(question.answer, Math.max(0, question.deadline - performance.now()));
  }

  function end(read: Key[]) {
    const isHeard = listener !== undefined || watching !== undefined;
    if (isHeard || !read.some((key) => key.name === "cancel")) return receive(read);
    question?.drop();
    process.kill(process.pid, "SIGINT");
  }

  function receive(read: Key[]) {
    if (isAnswerDue() && read.some((key) => ENDING.has(key.name))) {
      held = answerOrLimit().then(() => end(read));
      return;
    }
    const at = read.findIndex((key) => key.name === "toggleDetails");
    if (!captor && at >= 0 && read.length > 1) {
      for (const part of [read.slice(0, at), read.slice(at, at + 1), read.slice(at + 1)]) {
        if (part.length > 0) receive(part);
      }
      return;
    }
    const isSpent = watching === undefined && !captor && view.isSpent();
    const typed = isSpent ? read.filter((key) => !STOPPING.has(key.name)) : read;
    if (typed.length > 0) view.pressed();
    const keys = (captor ? captor(typed) : typed).filter((key) => !obey(key));
    const isRunning = watching !== undefined && !listener;
    const kept = isRunning ? typedDuringRun(keys, waiting) : keys;
    waiting.push(...kept);
    if (isRunning && kept.length > 0) view.typedAhead();
    if (listener) listener();
    else if (!isRunning) interruptIfCancelled();
  }

  function heldWait(holding: Holding) {
    if (holding === "reply") return REPLY_PIECE_WAIT_MS;
    return isReplyBegun ? SPLIT_ANSWER_WAIT_MS : ESCAPE_WAIT_MS;
  }

  function releaseHeld() {
    const keys = replies!.release();
    if (keys.length === 0) return;
    receive(reader.read(keys));
    if (reader.isUnfinished()) receive(reader.flush());
  }

  function onData(chunk: Uint8Array) {
    clearTimeout(escape);
    let unread = replies ? replies.read(chunk) : chunk;
    if (lines) return lines.read(unread);
    while (unread.length > 0 && !lender) {
      const enter = unread.indexOf(CARRIAGE_RETURN);
      const end = enter < 0 ? unread.length : enter + 1;
      receive(reader.read(unread.subarray(0, end)));
      unread = unread.subarray(end);
    }
    if (lender) return void (unread.length > 0 && lender(unread));
    const holding = replies?.holding() ?? "nothing";
    if (holding !== "nothing") escape = setTimeout(releaseHeld, heldWait(holding));
    else if (reader.isUnfinished()) escape = setTimeout(() => receive(reader.flush()), ESCAPE_WAIT_MS);
  }

  function attach() {
    if (restore || isLent || (lines && isForeground() === false)) return;
    reader = createKeyReader();
    restore = restoreOnExit(() => {
      restore = undefined;
      clearTimeout(escape);
      stdin.off("data", onData);
      stdin.pause();
      if (isForeground() === false) return;
      stdin.setRawMode(false);
      write(PASTE_OFF);
    });
    enterRawMode();
    keepExitFromResettingTheTerminal();
    write(PASTE_ON);
    stdin.on("data", onData);
    stdin.resume();
  }

  function take() {
    if (holds++ > 0) return;
    process.on("SIGCONT", continued);
    check = setInterval(attachIfStillInFront, FOREGROUND_CHECK_MS);
  }

  function release({ keepsTyped = false } = {}) {
    if (--holds > 0) return;
    process.removeListener("SIGCONT", continued);
    clearInterval(check);
    if (!keepsTyped) waiting.length = 0;
    detach();
  }

  function forwarding(onInput: (keys: Uint8Array) => void) {
    return restoreOnExit(() => {
      stdin.off("data", onInput);
      stdin.pause();
      if (isForeground() !== false) stdin.setRawMode(false);
    });
  }

  function ask(onBackground: (color: string) => void) {
    const { promise, resolve } = Promise.withResolvers<void>();
    replies = createReplyFilter({
      background(color) {
        isReplyBegun = true;
        onBackground(color);
      },
      attributes() {
        isReplyBegun = false;
        resolve();
      },
    });
    take();
    attach();
    write(ASK_BACKGROUND);
    let isHeld = true;
    const drop = () => {
      if (!isHeld) return;
      isHeld = false;
      release({ keepsTyped: true });
    };
    const asked = { answer: promise, drop, deadline: performance.now() + ANSWER_LIMIT_MS, isAnswered: false };
    question = asked;
    void promise.then(async () => {
      asked.isAnswered = true;
      await held;
      drop();
    });
    return settledWithin(promise, ANSWER_WAIT_MS).then(() => held);
  }

  function readLines(reader: LineReader): Disposable {
    const rawIfRead = () => void (restore && !stdin.readableEnded && stdin.setRawMode(true));
    const opened = readLinesFrom(reader, {
      stdin,
      attach,
      detach,
      raw: rawIfRead,
      cooked: () => void stdin.setRawMode(false),
    });
    take();
    lines = opened;
    opened.start();
    return {
      [Symbol.dispose]() {
        opened.close();
        lines = undefined;
        if (isForeground() !== false) rawIfRead();
        release({ keepsTyped: true });
      },
    };
  }

  return {
    ask,
    readLines,
    async awaitAnswer() {
      await answerOrLimit();
      question?.drop();
    },
    isLent: () => isLent,
    read: onData,
    capture(onKeys: (keys: Key[]) => Key[], { keepsTyped = false } = {}): Disposable {
      captor = onKeys;
      const typedAhead = keepsTyped ? [] : waiting.splice(0);
      if (typedAhead.length > 0) queueMicrotask(() => receive(typedAhead));
      return { [Symbol.dispose]: () => void (captor = undefined) };
    },
    lend(onInput?: (keys: Uint8Array) => void): Disposable {
      detach();
      isLent = true;
      const forwarded = onInput && forwarding(onInput);
      if (onInput) {
        stdin.setRawMode(true);
        keepExitFromResettingTheTerminal();
        stdin.on("data", onInput);
        stdin.resume();
        lender = onInput;
      }
      return {
        [Symbol.dispose]() {
          forwarded?.[Symbol.dispose]();
          isLent = false;
          lender = undefined;
          if (holds > 0 && isForeground() === true) attach();
        },
      };
    },
    hold(): Disposable {
      take();
      attach();
      return { [Symbol.dispose]: () => release() };
    },
    watch(typeAhead: TypeAhead, isDrafting = false): Disposable {
      take();
      watching = typeAhead;
      isDraftKept = isDrafting;
      waiting = typedDuringRun(waiting, []);
      if (isForeground() === true) attach();
      return {
        [Symbol.dispose]() {
          watching = undefined;
          release();
        },
      };
    },
    hasTypedAhead: () => textTyped(waiting).trim() !== "",
    isTypingAhead: () => isDraftKept || textTyped(waiting) !== "",
    next: () => waiting.shift(),
    giveBack(text: string) {
      if (holds === 0 || watching === "discarded") return undefined;
      const typed = textTyped(waiting);
      if (typed && shellLineIn(text) !== undefined) return text;
      const isUnsentCommand = shellLineIn(typed) !== undefined;
      if (isUnsentCommand) waiting = waiting.filter((key) => key.name !== "text");
      const apart = typed && !isUnsentCommand ? `${text}\n` : text;
      waiting.unshift({ name: "text", text: apart });
      return isUnsentCommand ? typed : undefined;
    },
    listen(onKeys: () => void): Disposable {
      listener = onKeys;
      if (waiting.length > 0) onKeys();
      return {
        [Symbol.dispose]() {
          listener = undefined;
          if (holds > 1) interruptIfCancelled();
        },
      };
    },
  };
}

async function settledWithin(settled: Promise<void>, milliseconds: number) {
  const late = Promise.withResolvers<void>();
  const timer = setTimeout(late.resolve, milliseconds);
  await Promise.race([settled, late.promise]);
  clearTimeout(timer);
}

function textTyped(keys: Key[]) {
  const { before, after } = keys.reduce(editDraft, emptyInput);
  return before + after;
}

export type Keyboard = ReturnType<typeof createKeyboard>;
