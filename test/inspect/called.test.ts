import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { inspecting } from "~test/support/inspecting.ts";

setDefaultTimeout(60_000);

let world: Awaited<ReturnType<typeof inspecting>>;
beforeEach(async () => void (world = await inspecting()));
afterEach(() => world.remove());

test.each(["bash lib.sh", "sh lib.sh", "./lib.sh", ". ./lib.sh", "source lib.sh"])(
  "what a script runs with %s is read with it",
  async (line) => {
    await world.write({ "x.sh": `${line}\n`, "lib.sh": "echo CALLED\n" });
    await world.run("bash x.sh");
    expect(world.prompts.join("")).toContain("echo CALLED");
  },
);

test("only one level is read", async () => {
  await world.write({ "x.sh": ". ./one.sh\n", "one.sh": ". ./two.sh\n", "two.sh": "echo DEEPER\n" });
  await world.run("bash x.sh");
  expect(world.prompts.join("")).not.toContain("DEEPER");
});

test("more than ten called scripts are unsure", async () => {
  const names = Array.from({ length: 11 }, (_, at) => `${at}.sh`);
  await world.write(Object.fromEntries(names.map((name) => [name, "echo\n"])));
  await world.write({ "x.sh": names.map((name) => `. ./${name}`).join("\n") });
  const found = await world.run("bash x.sh");
  expect(found).toMatchObject({ kind: "unsure", findings: [{ finding: expect.stringContaining("more than 10") }] });
});

test("a path in a variable is told to the model, which gives the verdict", async () => {
  await world.write({ "x.sh": '. "$PREFIX/lib.sh"\n' });
  expect(await world.run("bash x.sh")).toMatchObject({ kind: "safe" });
  expect(world.prompts.join("")).toContain("$PREFIX/lib.sh");
});
