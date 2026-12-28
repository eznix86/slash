import { CHECK, openLog } from "~/inspect/log.ts";

const [home, writer] = process.argv.slice(2);
const log = openLog(home!);
for (let at = 0; at < 40; at++) {
  await log.add([
    {
      key: `npm:${writer}-${at}:1.0.0`,
      print: "made-up",
      verdict: "safe",
      finding: "x".repeat(5000),
      file: "",
      read: "quick",
      model: "",
      date: new Date().toISOString(),
      check: CHECK,
    },
  ]);
}
