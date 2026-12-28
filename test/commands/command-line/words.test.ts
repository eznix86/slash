import { typedLine } from "~/commands/command-line/words.ts";
import { expect, test } from "bun:test";
import { readAction } from "~/commands/command-line/command-line.ts";
import { compactionIn, steeredCompaction, isOwnLine } from "~/commands/command-line/words.ts";

const read = (argv: string, piped = "", stdinIsTerminal = true) =>
  readAction(argv.split(" "), { readPiped: async () => piped, stdinIsTerminal });
const run = { place: "folder", session: { kind: "current" }, requestedModel: undefined } as const;
const fresh = { ...run, session: { kind: "new" } } as const;
const global = { ...run, place: "global" } as const;

test("new and chat as the first word are commands, and the rest is the prompt", async () => {
  for (const word of ["new", "n", "NEW"]) {
    expect(await read(word)).toEqual({ kind: "chat", prompt: undefined, ...fresh });
    expect(await read(`${word} fix the login`)).toEqual({ kind: "prompt", prompt: "fix the login", ...fresh });
  }
  for (const word of ["chat", "c", "Chat"]) {
    expect(await read(word)).toEqual({ kind: "chat", prompt: undefined, ...run });
    expect(await read(`${word} fix it`)).toEqual({ kind: "chat", prompt: "fix it", ...run });
  }
  expect(await read("new -i fix it")).toEqual({ kind: "chat", prompt: "fix it", ...fresh });
});

test("global opens a chat alone and runs a prompt once, and the words combine in any order", async () => {
  for (const word of ["global", "g"]) {
    expect(await read(word)).toEqual({ kind: "chat", prompt: undefined, ...global });
    expect(await read(`${word} what is a monad`)).toEqual({ kind: "prompt", prompt: "what is a monad", ...global });
  }
  const both = { ...global, session: { kind: "new" } } as const;
  expect(await read("g n")).toEqual({ kind: "chat", prompt: undefined, ...both });
  expect(await read("n c g fix it")).toEqual({ kind: "chat", prompt: "fix it", ...both });
});

test("--help after a word shows the help and starts no run", async () => {
  for (const text of ["sessions --help", "s --help", "todos -h", "settings --help"]) {
    expect(await read(text)).toEqual({ kind: "help" });
  }
  expect(await read("models --help me choose")).toEqual({ kind: "prompt", prompt: "models --help me choose", ...run });
});

test("the other words are commands only when they are the whole input", async () => {
  for (const word of ["sessions", "session", "s", "S"]) {
    expect(await read(word)).toEqual({ kind: "sessions", place: "folder" });
    expect(await read(`g ${word}`)).toEqual({ kind: "sessions", place: "global" });
  }
  for (const word of ["models", "model", "m"]) expect(await read(word)).toEqual({ kind: "models" });
  for (const word of ["providers", "provider", "p"]) expect(await read(word)).toEqual({ kind: "providers" });
  for (const word of ["help", "h"]) expect(await read(word)).toEqual({ kind: "help" });
  for (const text of ["models are slow, why?", "s is a letter", "p q"]) {
    expect(await read(text)).toEqual({ kind: "prompt", prompt: text, ...run });
  }
  expect(await read("new s")).toEqual({ kind: "prompt", prompt: "s", ...fresh });
  expect(await read("g models")).toEqual({ kind: "prompt", prompt: "models", ...global });
});

test("a word after the first word or inside quotes is text", async () => {
  expect(await read("a new idea")).toEqual({ kind: "prompt", prompt: "a new idea", ...run });
  expect(await readAction(["new idea"], { readPiped: async () => "", stdinIsTerminal: true })).toEqual({
    kind: "prompt",
    prompt: "new idea",
    ...run,
  });
});

test("piped text is the prompt of a word that runs once", async () => {
  expect(await read("new", "some text", false)).toEqual({ kind: "prompt", prompt: "some text", ...fresh });
  expect(await read("g explain", "some text", false)).toEqual({
    kind: "prompt",
    prompt: "explain\n\nsome text",
    ...global,
  });
});

test("without a terminal or a pipe, a word that would open the chat asks for the chat", async () => {
  for (const words of ["new", "g", "c"]) expect(await read(words, "", false)).toMatchObject({ kind: "chat" });
});

test("--session names a session for this run, and not together with a new one", async () => {
  const named = { ...run, session: { kind: "named", id: "abc" } } as const;
  expect(await read("--session abc go")).toEqual({ kind: "prompt", prompt: "go", ...named });
  const refused = { kind: "misused", reason: "--session cannot be used with a new session" } as const;
  expect(await read("new --session abc go")).toEqual(refused);
  expect(await read("--new --session abc go")).toEqual(refused);
});

test("sessions delete with one id is a command, and longer text stays a prompt", async () => {
  const id = "2026-01-01T00-00-00-000Z";
  expect(await read(`sessions delete ${id}`)).toEqual({ kind: "deleteSession", place: "folder", id });
  expect(await read("g S DELETE nope")).toEqual({ kind: "deleteSession", place: "global", id: "nope" });
  for (const text of ["sessions delete", "sessions delete the old logs", "models delete x", "sessions remove x"]) {
    expect(await read(text)).toEqual({ kind: "prompt", prompt: text, ...run });
  }
});

test("options may stand before the words", async () => {
  const fixed = { ...fresh, requestedModel: "x" };
  expect(await read("--model x n fix it")).toEqual({ kind: "prompt", prompt: "fix it", ...fixed });
  expect(await read("--model=x n fix it")).toEqual({ kind: "prompt", prompt: "fix it", ...fixed });
  expect(await read("-i g")).toEqual({ kind: "chat", prompt: undefined, ...global });
  expect(await read("--new g -i hi")).toEqual({ kind: "chat", prompt: "hi", ...global, session: { kind: "new" } });
  expect(await read("--session n go")).toEqual({
    kind: "prompt",
    prompt: "go",
    ...run,
    session: { kind: "named", id: "n" },
  });
  expect(await read("-- n")).toEqual({ kind: "prompt", prompt: "n", ...run });
});

test("-b and b start a background run, b alone lists the tasks, and tasks takes read and stop", async () => {
  const background = { kind: "background", prompt: "fix it", place: "folder", requestedModel: undefined } as const;
  for (const words of ["-b fix it", "--background fix it", "b fix it", "B fix it", "new b fix it"]) {
    expect(await read(words)).toEqual(background);
  }
  expect(await read("g b fix it")).toEqual({ ...background, place: "global" });
  expect(await read("b", "piped")).toEqual({ ...background, prompt: "piped" });
  for (const words of ["b", "tasks", "task"]) expect(await read(words)).toEqual({ kind: "tasks" });
  expect(await read("tasks read 3")).toEqual({ kind: "readTask", id: 3 });
  expect(await read("task stop 3")).toEqual({ kind: "stopTask", id: 3 });
  expect(await read("-b")).toEqual({ kind: "misused", reason: "-b needs a prompt" });
  for (const text of ["tasks read all", "tasks are slow"]) {
    expect(await read(text)).toEqual({ kind: "prompt", prompt: text, ...run });
  }
});

test("settings has four spellings, one set for every place, and takes a name and a value", async () => {
  for (const word of ["settings", "setting", "config", "configs", "Config"]) {
    expect(await read(word)).toEqual({ kind: "settings" });
    expect(await read(`g ${word}`)).toEqual({ kind: "settings", place: "global" });
    expect(await read(`${word} chat on`)).toEqual({ kind: "settings", setting: { name: "chat", value: "on" } });
  }
  expect(await read("g settings chat on")).toEqual({ kind: "settings", setting: { name: "chat", value: "on" } });
  for (const text of ["settings are all wrong", "config the nginx server", "new config", "config -i x"]) {
    expect((await read(text)).kind).not.toBe("settings");
  }
  expect(await read("c")).toMatchObject({ kind: "chat" });
});

test("--once asks for a single run, and not together with a chat", async () => {
  expect(await read("--once fix it")).toEqual({ kind: "prompt", prompt: "fix it", once: true, ...run });
  expect(await read("--once n fix it")).toEqual({ kind: "prompt", prompt: "fix it", once: true, ...fresh });
  for (const words of ["--once -i hi", "--once c hi"]) {
    expect(await read(words)).toEqual({ kind: "misused", reason: "--once cannot be used with a chat" });
  }
});

test("compact alone is a command, in the global conversation too, and with words after it a prompt", async () => {
  expect(await read("compact")).toEqual({ kind: "compact", place: "folder" });
  expect(await read("g compact")).toEqual({ kind: "compact", place: "global" });
  expect(await read("compact the css")).toEqual({ kind: "prompt", prompt: "compact the css", ...run });
});

test("in a chat the words after /compact are instructions, and during a run the word alone is enough", () => {
  expect(compactionIn("/compact")).toEqual({ instructions: undefined });
  expect(compactionIn("/ compact keep the names")).toEqual({ instructions: "keep the names" });
  expect(compactionIn("compact")).toBeUndefined();
  expect(steeredCompaction("compact")).toEqual({ instructions: undefined });
  expect(steeredCompaction("/compact keep the names")).toEqual({ instructions: "keep the names" });
  expect(steeredCompaction("compact the css")).toBeUndefined();
});

test("/history typed while a run that started by itself works waits at the prompt", () => {
  expect(isOwnLine("/history")).toBe(true);
});

test("sandbox with a mode is the switch, and blocked with a mode goes to the agent", async () => {
  expect(await read("sandbox off")).toEqual({ kind: "settings", setting: { name: "sandbox", value: "off" } });
  expect(await read("blocked off")).toEqual({ kind: "prompt", prompt: "blocked off", ...run });
  expect(typedLine("/sandbox off")).toMatchObject({ kind: "setting" });
  expect(typedLine("/blocked off")).toMatchObject({ kind: "prompt" });
});
