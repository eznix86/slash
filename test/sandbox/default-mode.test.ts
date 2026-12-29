import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openSettings } from "~/config/settings.ts";
import { defaultMode, toTurnOn } from "~/sandbox/default-mode.ts";

const all = (program: string) => `/usr/bin/${program}`;
const without = (missing: string) => (program: string) => (program === missing ? null : all(program));

test("macOS has the sandbox on, without looking for a program", () => {
  expect(defaultMode({ platform: "darwin", find: () => null })).toBe("on");
});

test("Linux with bwrap, socat and rg has the sandbox on", () => {
  expect(defaultMode({ platform: "linux", find: all })).toBe("on");
  expect(toTurnOn({ platform: "linux", find: all })).toBeUndefined();
});

test.each(["bwrap", "socat", "rg"])("Linux without %s has the sandbox off and says what to install", (program) => {
  const linux = { platform: "linux", find: without(program) } as const;
  expect(defaultMode(linux)).toBe("off");
  expect(toTurnOn(linux)).toBe("To turn it on, install bubblewrap, socat and ripgrep");
});

test("another system has the sandbox off, with nothing to install", () => {
  expect(defaultMode({ platform: "win32", find: all })).toBe("off");
  expect(toTurnOn({ platform: "win32", find: all })).toBeUndefined();
});

let directory = "";
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "slash-sandbox-default-"));
});
afterEach(() => rm(directory, { recursive: true, force: true }));

const settings = () => openSettings(join(directory, "settings.json"), join(directory, "settings.lock"));

test("with no saved choice the mode is the default of this computer", async () => {
  expect(await settings().optionOf("sandbox")).toBe(defaultMode());
  expect(await settings().savedOption("sandbox")).toBeUndefined();
});

test.each(["on", "background", "off"] as const)("a saved %s wins over the default", async (mode) => {
  await settings().saveOption("sandbox", mode);
  expect(await settings().optionOf("sandbox")).toBe(mode);
  expect(await settings().savedOption("sandbox")).toBe(mode);
});
