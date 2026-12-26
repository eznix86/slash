import { createTerminal } from "~/console/terminal.ts";
import { abortOnCtrlC } from "~/support/interrupt.ts";

const terminal = createTerminal();
using _keyboard = terminal.holdKeyboard();
{
  using _keys = terminal.watchKeys("kept");
  await using _interrupt = abortOnCtrlC(async () => {});
  const read = Promise.withResolvers<unknown>();
  process.stdin.once("data", read.resolve);
  process.stderr.write("ready\n");
  await read.promise;
}
await Bun.sleep(200);
process.stderr.write("survived\n");
