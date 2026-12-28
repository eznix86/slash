import { systemRuntime } from "~/sandbox/runtime.ts";

const runtime = systemRuntime();
const state = await runtime.start(async () => false);
process.on("SIGINT", () => console.log("interrupted"));
console.log(state.kind);
for await (const line of console) {
  if (line === "stop") await runtime.stop();
  console.log("done");
}
