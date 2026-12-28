import { expect, test } from "bun:test";
import { join } from "node:path";

const script = join(import.meta.dir, "..", "support", "asked-line.ts");

test("a key that waits in the terminal when the question is asked is thrown away", async () => {
  let screen = "";
  const child = Bun.spawn([process.execPath, script], {
    env: { ...process.env },
    terminal: { cols: 80, rows: 20, data: (_, chunk) => void (screen += new TextDecoder().decode(chunk)) },
  });
  const shows = async (text: string) => {
    while (!screen.includes(text)) await Bun.sleep(5);
  };
  await shows("[switching]");
  child.terminal!.write("y");
  await shows("[prompt]");
  child.terminal!.write("\r");
  await child.exited;

  expect(screen).toContain("[line ]");
});
