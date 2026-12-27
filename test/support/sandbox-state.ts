import { systemRuntime } from "~/sandbox/runtime.ts";

const runtime = systemRuntime();
console.log((await runtime.start(async () => false)).kind);
await runtime.stop();
process.exit(0);
