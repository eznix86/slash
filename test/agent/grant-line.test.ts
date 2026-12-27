import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commandGrant } from "~/agent/questions/local-command.ts";

let root = "";

beforeAll(async () => (root = await realpath(await mkdtemp(join(tmpdir(), "slash-grant-")))));
afterAll(() => rm(root, { recursive: true, force: true }));

async function project(name: string, files: Record<string, string>) {
  const folder = join(root, name);
  for (const [path, text] of Object.entries(files)) await Bun.write(join(folder, path), text);
  return folder;
}

const keys = (command: string, folder: string) => {
  const grant = commandGrant(command, folder);
  return grant && { here: grant.key, everywhere: grant.everywhere };
};

test.each([
  ["true && touch x", "true || touch x"],
  ["touch x; touch y", "touch x | touch y"],
  ["A=1; touch x", "A=2; touch x"],
  ["git commit -m one && git push", "git commit -m two && git push"],
])("%s and %s are kept apart", (one, other) => {
  expect(commandGrant(one, root)?.key).not.toBe(commandGrant(other, root)?.key);
});

test.each([
  ["make deploy", "Makefile", "deploy:\n\techo one\n", "deploy:\n\techo two\n"],
  [
    "make deploy",
    "Makefile",
    "deploy: build\n\techo\nbuild:\n\techo one\n",
    "deploy: build\n\techo\nbuild:\n\techo two\n",
  ],
  ["./x.sh", "x.sh", "echo one\n", "echo two\n"],
  ["bash x.sh", "x.sh", "echo one\n", "echo two\n"],
  ["bash -e x.sh", "x.sh", "echo one\n", "echo two\n"],
  ["python3 x.py", "x.py", "print(1)\n", "print(2)\n"],
  ["npm run go", "package.json", '{"scripts":{"go":"echo one"}}', '{"scripts":{"go":"echo two"}}'],
  [
    "npm run go",
    "package.json",
    '{"scripts":{"go":"echo","prego":"echo one"}}',
    '{"scripts":{"go":"echo","prego":"rm x"}}',
  ],
])("what %s is kept for changes with the text of %s", async (command, file, before, after) => {
  const folder = await project("changing", { [file]: before });
  const first = keys(command, folder);
  await Bun.write(join(folder, file), after);
  const second = keys(command, folder);
  expect(first).toBeDefined();
  expect(second!.here).not.toBe(first!.here);
  expect(second!.everywhere).not.toBe(first!.everywhere);
  await rm(folder, { recursive: true });
});

test("a script that a script calls counts too", async () => {
  const folder = await project("nested", { "package.json": '{"scripts":{"go":"./ci.sh"}}', "ci.sh": "echo one\n" });
  const before = keys("npm run go", folder)!;
  await Bun.write(join(folder, "ci.sh"), "echo two\n");
  expect(keys("npm run go", folder)!.everywhere).not.toBe(before.everywhere);
});

test("another project with the same script is covered by g, and one with another script is not", async () => {
  const one = await project("one", { Makefile: "go:\n\techo one\n" });
  const same = await project("same", { Makefile: "go:\n\techo one\n" });
  const other = await project("other", { Makefile: "go:\n\trm -r data\n" });
  expect(keys("make go", same)!.everywhere).toBe(keys("make go", one)!.everywhere!);
  expect(keys("make go", other)!.everywhere).not.toBe(keys("make go", one)!.everywhere);
});

test.each(["make -f other.mk go", "make -C sub go", "npm --prefix sub run go", "./missing.sh", "sh missing.sh"])(
  "%s is not offered to be kept, because what it runs cannot be read",
  async (command) => {
    const folder = await project("unread", { Makefile: "go:\n\techo\n" });
    expect(commandGrant(command, folder)).toBeUndefined();
  },
);

test.each(["bun test", "npm test", "bun run build", "bun build src/a.ts", "npm run loop"])(
  "%s can be kept when the scripts name the program itself",
  async (command) => {
    const scripts = { test: "bun test", build: "bun build src/a.ts", loop: "npm run back", back: "npm run loop" };
    const folder = await project("selfish", { "package.json": JSON.stringify({ scripts }) });
    expect(commandGrant(command, folder)).toBeDefined();
  },
);

test("a path inside a script counts from the folder where the command runs", async () => {
  const folder = await project("from-here", { "tools/go.sh": "./step.sh\n", "step.sh": "echo one\n" });
  const before = keys("sh tools/go.sh", folder)!;
  await Bun.write(join(folder, "step.sh"), "echo two\n");
  expect(keys("sh tools/go.sh", folder)!.here).not.toBe(before.here);
});
