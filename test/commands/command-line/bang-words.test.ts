import { expect, test } from "bun:test";
import { HELP, readAction } from "~/commands/command-line/command-line.ts";

const read = (argv: string[]) =>
  readAction(argv, { readPiped: () => Promise.reject(new Error("stdin was read")), stdinIsTerminal: false });
const commandOf = async (...argv: string[]) => {
  const action = await read(argv);
  return action.kind === "shell" ? action.command : action;
};

test("several words after ! stay the words the shell gave, quoted where needed", async () => {
  expect(await commandOf("!", "git", "commit", "-m", "two words")).toBe("git commit -m 'two words'");
  expect(await commandOf("!", "echo", "it's", "a|b", "*.ts", "", "--x=1")).toBe(
    "echo 'it'\\''s' 'a|b' '*.ts' '' --x=1",
  );
  expect(await commandOf("!", "git", "log", "--", "file", "--help")).toBe("git log -- file --help");
});

test("a single word after ! is a line for the shell", async () => {
  expect(await commandOf("!", "ls | wc -l")).toBe("ls | wc -l");
  expect(await commandOf("!ls | wc -l")).toBe("ls | wc -l");
  expect(await commandOf("!ls", "-la")).toBe("ls -la");
});

test("! combines with the words and options of a prompt", async () => {
  expect(await read(["new", "!", "ls"])).toMatchObject({ kind: "shell", session: { kind: "new" } });
  expect(await read(["g", "!", "ls"])).toMatchObject({ kind: "shell", place: "global" });
  expect(await read(["--session", "a1", "!", "ls"])).toMatchObject({ session: { kind: "named", id: "a1" } });
  for (const chat of [["c"], ["-i"]]) {
    expect(await read([...chat, "!", "ls", "-la"])).toMatchObject({ kind: "chat", command: "ls -la" });
  }
});

test("! without a command, or in the background, is misuse", async () => {
  expect(await read(["!"])).toMatchObject({ kind: "misused", reason: expect.stringContaining("! needs a command") });
  expect(await read(["-b", "!", "ls"])).toEqual({ kind: "misused", reason: "-b cannot run a ! command" });
});

test("a ! later in a prompt leaves it a prompt", async () => {
  const action = await readAction(["run", "!", "now"], { readPiped: async () => "", stdinIsTerminal: true });
  expect(action).toMatchObject({ kind: "prompt", prompt: "run ! now" });
  expect(HELP).toContain("! <command>");
});
