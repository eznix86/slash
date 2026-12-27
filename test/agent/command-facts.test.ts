import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commandFacts } from "~/agent/questions/command-facts.ts";

let root = "";
let folder = "";

beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "slash-facts-")));
  folder = join(root, "project");
  const scripts = { long: `echo ${"a".repeat(400)}`, prego: "echo before", go: "echo go", postgo: "echo after" };
  await Bun.write(join(folder, "package.json"), JSON.stringify({ scripts }));
  await Bun.write(
    join(folder, "Makefile"),
    "up: build\n\tdocker compose up\nbuild:\n\trm -rf out\nx:\n\techo $(HOME)\n",
  );
  await Bun.write(join(folder, "kept.txt"), "x\n");
  await Bun.write(join(root, "beside.txt"), "x\n");
  await Bun.$`git init -q && git add -A && git -c user.name=t -c user.email=t@t commit -qm first`.cwd(folder);
});
afterAll(() => rm(root, { recursive: true, force: true }));

const facts = (command: string) => commandFacts(command, { cwd: folder, isGlobal: false, made: new Set() });

test("a script that is cut says so", async () => {
  expect((await facts("npm run long")).scripts!["npm long"]).toEndWith("(cut: 105 more characters are not shown)");
});

test("the hooks of a package script are shown with it", async () => {
  expect((await facts("npm run go")).scripts).toEqual({
    "npm go": "prego: echo before; echo go; postgo: echo after",
  });
});

test("what a make target needs is shown with it", async () => {
  expect((await facts("make up")).scripts).toEqual({ "make up": "docker compose up; build: rm -rf out" });
});

test("a recipe that make fills in says it is not certain", async () => {
  expect((await facts("make x")).scripts!["make x"]).toContain("not certain: make fills in variables");
});

test.each(["make -f other.mk up", "make -C sub up", "make --file=other.mk up"])(
  "%s shows no recipe",
  async (command) => {
    expect((await facts(command)).scripts).toBeUndefined();
  },
);

test("a project in a temporary folder has its own files inside it, and its neighbours outside", async () => {
  const { files } = await facts("cat kept.txt ./kept.txt ../beside.txt");
  expect(files!["./kept.txt"]).toStartWith("inside the project");
  expect(files!["../beside.txt"]).toBe("outside the project, cannot be brought back once lost");
});

test("/tmp/ as a target is a temporary folder", async () => {
  expect((await facts("cp kept.txt /tmp/")).files!["/tmp/"]).toStartWith("temporary folder");
});
