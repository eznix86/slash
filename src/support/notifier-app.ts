import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import icon from "~root/assets/slash.icns" with { type: "file" };
import { hasCode } from "~/support/files.ts";
import { isNumber, isRecord } from "~/support/guards.ts";
import { parsedJson } from "~/support/parsed-json.ts";
import script from "~/support/notifier.applescript" with { type: "file" };

export type Build = (command: string[]) => Promise<string>;

const IDENTITY = {
  CFBundleIdentifier: "io.github.eznix86.slash",
  CFBundleName: "Slash",
  CFBundleDisplayName: "Slash",
  LSUIElement: true,
};

const DROPPED_KEY = /^(CFBundleIconName|NS\w*UsageDescription)$/;

const UNFINISHED = "build-";
const ABANDONED_AFTER_MS = 10 * 60_000;
const RETRY_AFTER_MS = 24 * 60 * 60_000;

export const appIn = (folder: string) => join(folder, "Slash.app");

const hashFileIn = (folder: string) => join(folder, "hash");

const failureFileIn = (folder: string) => join(folder, "failed");

function sourceHash() {
  const hasher = new Bun.CryptoHasher("sha256");
  for (const file of [script, icon]) hasher.update(readFileSync(file));
  return hasher.digest("hex");
}

export function isBuilt(folder: string) {
  try {
    return existsSync(appIn(folder)) && readFileSync(hashFileIn(folder), "utf8") === sourceHash();
  } catch {
    return false;
  }
}

export function isOutdated(folder: string) {
  return existsSync(appIn(folder)) && existsSync(hashFileIn(folder)) && !isBuilt(folder);
}

export function forgetBuild(folder: string) {
  try {
    rmSync(hashFileIn(folder), { force: true });
  } catch {
    return;
  }
}

export function markFailed(folder: string) {
  forgetBuild(folder);
  try {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    writeFileSync(failureFileIn(folder), JSON.stringify({ hash: sourceHash(), at: Date.now() }));
  } catch {
    return;
  }
}

export function hasFailed(folder: string) {
  try {
    const failure = parsedJson(readFileSync(failureFileIn(folder), "utf8"));
    if (!isRecord(failure) || !isNumber(failure.at)) return false;
    return failure.hash === sourceHash() && Date.now() - failure.at < RETRY_AFTER_MS;
  } catch {
    return false;
  }
}

async function identify(plist: string, build: Build) {
  const written = parsedJson(await build(["plutil", "-convert", "json", "-o", "-", plist]));
  if (!isRecord(written)) throw new Error(`Cannot read ${plist}`);
  const kept = Object.entries(written).filter(([key]) => !DROPPED_KEY.test(key));
  await Bun.write(plist, JSON.stringify({ ...Object.fromEntries(kept), ...IDENTITY }));
  await build(["plutil", "-convert", "xml1", plist]);
}

async function compile(temporary: string, build: Build) {
  const app = appIn(temporary);
  const source = join(temporary, "notifier.applescript");
  await Bun.write(source, await Bun.file(script).bytes());
  await build(["osacompile", "-o", app, source]);
  const resources = join(app, "Contents", "Resources");
  await Bun.write(join(resources, "applet.icns"), await Bun.file(icon).bytes());
  await rm(join(resources, "Assets.car"), { force: true });
  await identify(join(app, "Contents", "Info.plist"), build);
  await build(["codesign", "--force", "--deep", "-s", "-", app]);
}

async function moveIn(temporary: string, folder: string) {
  await rm(hashFileIn(folder), { force: true });
  await rename(appIn(folder), join(temporary, "old.app")).catch((error) => {
    if (!hasCode(error, "ENOENT")) throw error;
  });
  try {
    await rename(appIn(temporary), appIn(folder));
  } catch (error) {
    if (hasCode(error, "ENOTEMPTY") || hasCode(error, "EEXIST")) return;
    throw error;
  }
  await Bun.write(hashFileIn(temporary), sourceHash());
  await rename(hashFileIn(temporary), hashFileIn(folder));
}

async function sweep(folder: string) {
  for (const name of await readdir(folder)) {
    if (!name.startsWith(UNFINISHED)) continue;
    const path = join(folder, name);
    const started = await stat(path).catch(() => undefined);
    if (started && Date.now() - started.mtimeMs > ABANDONED_AFTER_MS) await rm(path, { recursive: true, force: true });
  }
}

export async function buildApp(folder: string, build: Build) {
  await mkdir(folder, { recursive: true, mode: 0o700 });
  await sweep(folder);
  const temporary = await mkdtemp(join(folder, UNFINISHED));
  try {
    await compile(temporary, build);
    await moveIn(temporary, folder);
    await rm(failureFileIn(folder), { force: true });
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}
