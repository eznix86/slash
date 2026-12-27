import { expect, test } from "bun:test";
import { renderMarkdown } from "~/console/rendering/markdown.ts";
import { createPalette } from "~/console/rendering/palette.ts";
import { documents } from "~test/support/documents.ts";
import { emulateScreen } from "~test/support/screen.ts";
import { createSurface } from "~test/support/surface.ts";

const size = { columns: 40, rows: 12 };

function setUp() {
  const { emulator, window, clock, frames, screen, message } = createSurface({ ...size, colors: true });
  const shownMessage = {
    append: message.append,
    tick() {
      if (message.isWaiting()) {
        message.advance();
        screen.open(message.block);
        screen.paint();
      }
      return message.isWaiting();
    },
    finish() {
      if (!message.hasText()) return;
      message.complete();
      screen.open(message.block);
      screen.commit();
      message.reset();
    },
  };
  function stream(text: string, chunkSize: number, ticksPerChunk: number) {
    for (let at = 0; at < text.length; at += chunkSize) {
      shownMessage.append(text.slice(at, at + chunkSize));
      for (let tick = 0; tick < ticksPerChunk; tick++) {
        clock.now += 16;
        shownMessage.tick();
      }
    }
  }
  const printLine = (line: string) => {
    if (message.hasText()) {
      message.catchUp();
      screen.open(message.block);
      screen.paint();
    }
    screen.print("note", line);
  };
  const catchUp = () => {
    message.catchUp();
    screen.open(message.block);
    screen.paint();
  };
  return {
    screen: emulator,
    window,
    clock,
    frames,
    message: { ...shownMessage, catchUp },
    stream,
    printLine,
  };
}

function directly(...blocks: string[]) {
  const screen = emulateScreen(size);
  for (const block of blocks) screen.write(block);
  return screen.text();
}

const rendered = (markdown: string) => renderMarkdown(markdown, { columns: size.columns, palette: createPalette({}) });

for (const [name, document] of Object.entries(documents)) {
  test(`${name}: however the text is chunked, the screen ends as a direct render`, () => {
    for (const [chunkSize, ticks] of [
      [1, 1],
      [7, 3],
      [90, 20],
      [document.length, 0],
    ] as const) {
      const { screen, message, stream } = setUp();
      stream(document, chunkSize, ticks);
      message.finish();
      if (name !== "table") expect(screen.text()).toBe(directly(rendered(document)));
      else expect(screen.text().endsWith(directly(rendered(document)).split("\n").slice(-6).join("\n"))).toBe(true);
    }
  });
}

test("several messages with lines between them stay whole, one empty line apart", () => {
  const { screen, message, stream, printLine } = setUp();
  stream(documents.headings, 5, 2);
  message.finish();
  printLine("a note");
  stream(documents.lists, 5, 2);
  message.finish();
  expect(screen.text()).toBe(directly(rendered(documents.headings), "\na note\n\n", rendered(documents.lists)));
});

test("a line written in the middle of a message lands below it, and the message goes on below the line", () => {
  const { screen, message, stream, printLine } = setUp();
  stream("First paragraph.\n\nSecond ", 4, 2);
  printLine("warning: slow");
  stream("half.", 4, 30);
  message.finish();
  message.append("Next message.");
  message.finish();
  expect(screen.text()).toBe(
    directly(
      rendered("First paragraph.\n\nSecond "),
      "\nwarning: slow\n\n",
      rendered("Second half."),
      "\n",
      rendered("Next message."),
    ),
  );
});

test("a failed attempt stays, and the retried answer follows it whole", () => {
  const { screen, message, stream, printLine } = setUp();
  stream("An attempt that **fails", 3, 2);
  message.finish();
  printLine("warning: retrying");
  stream(documents.code, 9, 2);
  message.finish();
  expect(screen.text()).toBe(
    directly(rendered("An attempt that **fails"), "\nwarning: retrying\n\n", rendered(documents.code)),
  );
});

test("after a resize nothing printed is changed, and the live text is redrawn once at the new width", () => {
  const { screen, window, message, stream, printLine } = setUp();
  printLine("printed before");
  const before = screen.text();
  stream("A first paragraph that stays.\n\nThe second one starts", 6, 20);
  window.columns = 25;
  screen.resize(25);
  stream(" here and then goes on for a while.", 6, 20);
  message.finish();
  expect(screen.text().startsWith(before)).toBe(true);
  expect(screen.text().slice(before.length).replace(/\s+/g, " ")).toContain("The second one starts here and then");
  expect(screen.text().split("A first paragraph")).toHaveLength(2);
  expect(screen.text().split("The second one")).toHaveLength(2);
});

test("text shown at once does not shrink again on the next frame", () => {
  const { screen, clock, message } = setUp();
  message.append("word ".repeat(60).trim());
  clock.now += 16;
  message.tick();
  message.catchUp();
  message.tick();
  const whole = screen.text();
  expect(whole.replace(/\s+/g, "")).toHaveLength(240);
  clock.now += 16;
  message.append(" more");
  message.tick();
  expect(screen.text().startsWith(whole)).toBe(true);
});

test("unfinished syntax never shows its raw markers", () => {
  const document =
    "Some **bold**, *slanted* and `code` with [a link](https://example.com) in it.\n\n```js\nrun();\n```";
  const { screen, message, clock } = setUp();
  for (const character of document) {
    message.append(character);
    clock.now += 400;
    message.tick();
    expect(screen.text()).not.toMatch(/\*|`|\[|\]\(/);
  }
});

test("every frame is one synchronized write", () => {
  const { frames, message, stream } = setUp();
  stream(documents.lists, 11, 4);
  message.finish();
  expect(frames.length).toBeGreaterThan(5);
  for (const frame of frames) {
    expect(frame).toStartWith("\x1b[?2026h");
    expect(frame).toEndWith("\x1b[?2026l");
    expect(frame.split("\x1b[?2026h")).toHaveLength(2);
  }
});

test("a burst flows over several frames, stays within the lag limit and is flushed on completion", () => {
  const { screen, clock, message } = setUp();
  const burst = "word ".repeat(60).trim();
  message.append(burst);
  const visible = () => screen.text().replace(/\s+/g, "").length;
  const total = burst.replace(/\s+/g, "").length;
  const seen: number[] = [];
  while (clock.now < 300) {
    clock.now += 16;
    message.tick();
    seen.push(visible());
  }
  expect(seen[0]).toBeLessThan(total / 2);
  expect(new Set(seen).size).toBeGreaterThan(8);
  expect(seen.at(-1)).toBe(total);

  message.append(" and the rest");
  message.finish();
  expect(screen.text().replace(/\s+/g, " ")).toEndWith("word and the rest");
});

test("a character or emoji is never split between frames", () => {
  const { screen, clock, message } = setUp();
  message.append("👨‍👩‍👧🇫🇷e\u0301".repeat(8));
  let waiting = true;
  while (waiting) {
    waiting = message.tick();
    clock.now += 16;
    expect(screen.text().replaceAll("\n", "")).toMatch(/^(👨‍👩‍👧|🇫🇷|e\u0301)*$/);
  }
});

test("a whole answer in one block takes about a second, and a huge one not much more", () => {
  for (const [length, shortest, longest] of [
    [1000, 800, 1050],
    [20_000, 1000, 1250],
  ] as const) {
    const { clock, message } = setUp();
    message.append("word ".repeat(length / 5));
    let waiting = true;
    while (waiting) {
      waiting = message.tick();
      clock.now += 16;
    }
    expect(clock.now).toBeWithin(shortest, longest);
  }
});
