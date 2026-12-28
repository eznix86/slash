import { afterEach, beforeEach, expect, test } from "bun:test";
import { broughtIn } from "~/inspect/brought-in.ts";
import { isUnchanged, sourcesOf } from "~/inspect/sources.ts";
import { inspecting } from "~test/support/inspecting.ts";

let world: Awaited<ReturnType<typeof inspecting>>;
beforeEach(async () => void (world = await inspecting()));
afterEach(() => world.remove());

const read = (command: string) => sourcesOf(broughtIn(command, world.folder));

test.each([
  ".npmrc",
  ".pnpmfile.cjs",
  "pnpm-workspace.yaml",
  "bunfig.toml",
  "package-lock.json",
  "bun.lock",
  "pnpm-lock.yaml",
  "yarn.lock",
])("%s that appears after the reading is a change", async (name) => {
  await world.write({ "package.json": { name: "app" } });
  const before = await read("npm install left-pad");
  await world.write({ [name]: "packages: []\n" });
  expect(await isUnchanged(before)).toBe(false);
});

test("a script that a read script calls is compared too", async () => {
  await world.write({ "x.sh": ". ./lib.sh\n", "lib.sh": "echo one\n" });
  const before = await read("bash x.sh");
  await world.write({ "lib.sh": "echo two\n" });
  expect(await isUnchanged(before)).toBe(false);
});
