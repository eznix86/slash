import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Programs } from "~/support/alert.ts";

export const PLIST = {
  CFBundleExecutable: "applet",
  CFBundleIconName: "applet",
  CFBundleName: "Slash",
  NSCameraUsageDescription: "camera",
  NSAppleMusicUsageDescription: "music",
};

type Faults = { failing?: string; opens?: number; beforeSigning?: () => Promise<void> };

export function fakeMac({ failing, opens = 0, beforeSigning }: Faults = {}) {
  const sent: string[][] = [];
  const built: string[][] = [];
  const programs: Programs = {
    send: (command) => void sent.push(command),
    async open(command) {
      sent.push(command);
      return opens;
    },
    async build(command) {
      built.push(command);
      const [program] = command;
      if (program === failing) throw new Error(`${program} failed`);
      if (program === "osacompile") compiled(command[2]!, readFileSync(command[3]!, "utf8"));
      if (program === "codesign") await beforeSigning?.();
      return command[2] === "json" ? JSON.stringify(PLIST) : "";
    },
  };
  return { programs, sent, built };
}

function compiled(app: string, source: string) {
  const resources = join(app, "Contents", "Resources");
  mkdirSync(resources, { recursive: true });
  writeFileSync(join(resources, "Assets.car"), "assets");
  writeFileSync(join(resources, "script"), source);
  writeFileSync(join(app, "Contents", "Info.plist"), "");
}

export async function meet(folder: string, count: number) {
  const arrivals = join(folder, "arrivals");
  appendFileSync(arrivals, ".");
  while (!existsSync(arrivals) || readFileSync(arrivals, "utf8").length < count) await Bun.sleep(5);
}
