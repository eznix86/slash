import { expect, test } from "bun:test";
import { HELP, readAction } from "~/commands/command-line/command-line.ts";

const read = (argv: string[], piped = "", stdinIsTerminal = true) =>
  readAction(argv, { readPiped: async () => piped, stdinIsTerminal });
const prompt = (text: string, options = {}) => ({
  kind: "prompt" as const,
  prompt: text,
  place: "folder" as const,
  session: { kind: "current" as const },
  requestedModel: undefined,
  ...options,
});

test("one word that names a command runs it, in any letter case", async () => {
  for (const word of ["providers", "provider", "Providers"]) {
    expect(await read([word])).toEqual({ kind: "providers" });
  }
  for (const word of ["models", "model", "MODELS"]) expect(await read([word])).toEqual({ kind: "models" });
  expect(await read(["Help"])).toEqual({ kind: "help" });
});

test("a command word followed by more words is a prompt", async () => {
  expect(await read(["models", "are", "slow,", "why"])).toEqual(prompt("models are slow, why"));
  expect(await read(["provider", "list", "is", "empty"])).toEqual(prompt("provider list is empty"));
  expect(await read(["help", "me"])).toEqual(prompt("help me"));
  expect(await read(["models are slow, why"])).toEqual(prompt("models are slow, why"));
  expect(await read(["/etc/hosts", "explain", "this"])).toEqual(prompt("/etc/hosts explain this"));
  expect(await read(["/models"])).toEqual(prompt("/models"));
  expect(await read(["prompt"])).toEqual(prompt("prompt"));
});

test("options count before the prompt, and are text after its first word", async () => {
  expect(await read(["--new", "--model", "big", "fix", "it"])).toEqual(
    prompt("fix it", { session: { kind: "new" }, requestedModel: "big" }),
  );
  expect(await read(["explain", "the", "--new", "flag"])).toEqual(prompt("explain the --new flag"));
  expect(await read(["what", "does", "--help", "do"])).toEqual(prompt("what does --help do"));
  expect(await read(["what", "does", "--version", "do"])).toEqual(prompt("what does --version do"));
  expect(await read(["--new", "models"])).toEqual(prompt("models", { session: { kind: "new" } }));
});

test("an unknown option before the prompt, or a missing value, is a usage error", async () => {
  expect(await read(["--yolo", "go"])).toEqual({ kind: "misused", reason: "unknown option '--yolo'. See / help." });
  expect(await read(["--intractive"])).toEqual({
    kind: "misused",
    reason: "unknown option '--intractive'. Did you mean --interactive? See / help.",
  });
  expect(await read(["--model"])).toEqual({ kind: "misused", reason: "option '--model <id>' argument missing" });
});

test("no words mean help on a terminal, the piped text as prompt, and misuse for an empty pipe", async () => {
  expect(await read([])).toEqual({ kind: "help" });
  expect(await read(["--help"])).toEqual({ kind: "help" });
  expect(await read([], "fix it", false)).toEqual(prompt("fix it"));
  expect(await read([], "", false)).toEqual({ kind: "misused" });
});

test("-i and --interactive start a chat, with or without a first prompt", async () => {
  const chat = {
    kind: "chat" as const,
    prompt: undefined,
    place: "folder" as const,
    session: { kind: "current" as const },
    requestedModel: undefined,
  };
  expect(await read(["-i"])).toEqual(chat);
  expect(await read(["--interactive", "--new", "--model", "big", "fix", "it"])).toEqual({
    ...chat,
    prompt: "fix it",
    session: { kind: "new" },
    requestedModel: "big",
  });
  expect(await read(["-i", "models"])).toEqual({ ...chat, prompt: "models" });
  expect(await read(["-i", "--help"])).toEqual({ kind: "help" });
  expect(await read(["explain", "-i"])).toEqual(prompt("explain -i"));
});

test("a chat never reads stdin", async () => {
  const readPiped = () => Promise.reject(new Error("stdin was read"));
  expect(await readAction(["-i", "go"], { readPiped, stdinIsTerminal: false })).toMatchObject({ kind: "chat" });
});

test("the help names the program, its commands and its options", () => {
  for (const part of [
    "Usage: / [options] <prompt>",
    "providers, provider, p",
    "models, model, m",
    "--new",
    "--model <id>",
    "-i, --interactive",
  ]) {
    expect(HELP).toContain(part);
  }
});

test("a command word or --help on its own never reads stdin", async () => {
  const readPiped = () => Promise.reject(new Error("stdin was read"));
  for (const word of ["help", "--help", "providers", "models"]) {
    await readAction([word], { readPiped, stdinIsTerminal: false });
  }
});
