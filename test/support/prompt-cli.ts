import { createTerminal } from "~/console/terminal.ts";

const terminal = createTerminal();
const abort = new AbortController();
if (process.env.ABORT_AFTER) setTimeout(() => abort.abort(new Error("the callback won")), +process.env.ABORT_AFTER);
try {
  const answer =
    process.env.ASK === "list"
      ? await terminal.choose(
          "Pick",
          Array.from({ length: Number(process.env.OPTIONS ?? 3) }, (_, index) => ({
            value: ["one", "two", "three"][index] ?? `row ${index}`,
            label: ["one", "two", "three"][index] ?? `row ${index}`,
          })),
          undefined,
          abort.signal,
        )
      : await terminal.ask("Paste it", { isSecret: process.env.ASK === "secret", signal: abort.signal });
  process.stderr.write(`got ${process.env.ASK === "secret" ? Bun.hash(answer) : JSON.stringify(answer)}\n`);
} catch (error) {
  process.stderr.write(`cancelled ${(error as Error).message}\n`);
}
process.stderr.write(`raw ${process.stdin.isRaw}\n`);
