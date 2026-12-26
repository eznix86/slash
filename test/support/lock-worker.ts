import { rmSync, writeFileSync } from "node:fs";
import { tryLockRemovedOnRelease } from "~/support/lock.ts";

const [lockPath, insidePath] = process.argv.slice(2) as [string, string];
const until = performance.now() + 1500;
let held = 0;
while (performance.now() < until) {
  const lock = tryLockRemovedOnRelease(lockPath);
  if (!lock) continue;
  using _lock = lock;
  writeFileSync(insidePath, "", { flag: "wx" });
  await Bun.sleep(0);
  rmSync(insidePath);
  held++;
}
process.stdout.write(`${held}\n`);
