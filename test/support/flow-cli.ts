import { createTerminal } from "~/console/terminal.ts";
import { abortOnCtrlC } from "~/support/interrupt.ts";
import { blockAnswer } from "~test/support/texts.ts";

const terminal = createTerminal();
using _cursor = terminal.hideCursor();
await using interrupt = abortOnCtrlC(async () => terminal.interrupt());
terminal.answer(blockAnswer);
if (process.env.FIRST === "interrupt") {
  process.kill(process.pid, "SIGINT");
  await Bun.sleep(20);
}
const started = performance.now();
await terminal.textHasFlowedOut();
process.stderr.write(`\nflowed in ${Math.round(performance.now() - started)}\n`);
if (process.env.THEN === "hang") await Bun.sleep(10_000);
await interrupt.throwIfRequested().catch(() => process.stderr.write("interrupted\n"));
