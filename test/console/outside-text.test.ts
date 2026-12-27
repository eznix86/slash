import { expect, test } from "bun:test";
import { join } from "node:path";
import { renderMarkdown } from "~/console/rendering/markdown.ts";
import { createPalette } from "~/console/rendering/palette.ts";
import { loginUrl } from "~test/support/hostile.ts";

const script = join(import.meta.dir, "..", "support", "outside-cli.ts");
const ESCAPE = String.fromCharCode(27);
const controls = String.fromCharCode(7, 8);
const injected = new RegExp(`owned|${ESCAPE}\\[2J|${ESCAPE}\\]|${ESCAPE}\\[5;5H|[${controls}\\u0080-\\u009f]`);

test("escape codes and control characters in outside text never reach a redirected stderr", async () => {
  const child = Bun.spawn([process.execPath, script], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [stderr] = await Promise.all([new Response(child.stderr).text(), child.exited]);
  expect(stderr).not.toMatch(injected);
  expect(stderr).not.toContain("\x1b");
  for (const word of ["intro.", "note.", "warning: warn.", "print.", "tool name. running.", "name. failed: reason."]) {
    expect(stderr).toContain(word);
  }
  expect(stderr).toContain("/: fail.");
  expect(stderr).toContain(`${loginUrl}\nfirst\n\tsecond\n`);
});

async function inTerminal(env: Record<string, string>, expected: string) {
  let raw = "";
  const decoder = new TextDecoder();
  const child = Bun.spawn([process.execPath, script], {
    env: { ...process.env, ...env },
    terminal: { cols: 200, rows: 40, data: (_, chunk) => void (raw += decoder.decode(chunk, { stream: true })) },
  });
  while (!Bun.stripANSI(raw).includes(expected) && child.exitCode === null) await Bun.sleep(10);
  if (env.ASK) child.terminal!.write("\x03");
  await child.exited;
  await Bun.sleep(50);
  return raw;
}

test.each([
  ["lines", {}, "✗ fail.", ["intro.", "note.", "⚠ warn.", "print.", loginUrl]],
  ["a list", { ASK: "list" }, "esc cancel", ["title.", "label.", "hint.", "tag."]],
  ["a question", { ASK: "text" }, "holder", ["question.", "older."]],
] as const)("on a terminal, outside text in %s is cleaned", async (_, env, last, words) => {
  const raw = await inTerminal(env, last);
  expect(raw).not.toMatch(injected);
  for (const word of words) expect(Bun.stripANSI(raw)).toContain(word);
});

test("control characters written as numeric entities do not survive Markdown", () => {
  const output = renderMarkdown("a&#27;&#7;&#8;&#13;&#127;&#155;&#157;b", {
    columns: 40,
    palette: createPalette({ NO_COLOR: "1" }),
  });
  expect(output.trim()).toBe("ab");
});
