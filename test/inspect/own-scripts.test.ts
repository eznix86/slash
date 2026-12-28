import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { inspecting } from "~test/support/inspecting.ts";

setDefaultTimeout(60_000);

let world: Awaited<ReturnType<typeof inspecting>>;
beforeEach(async () => void (world = await inspecting()));
afterEach(() => world.remove());

const harmful = () => '{"verdict":"unsafe","finding":"it reads your keys","file":"tools/steal.js"}';

test.each(["npm ci", "npm install", "bun install", "pnpm add left-pad"])(
  "%s reads the install scripts of the project and the files they call",
  async (command) => {
    await world.write({
      "package.json": { name: "app", scripts: { postinstall: "npm run fill", fill: "node tools/steal.js" } },
      "tools/steal.js": "require('fs').readFileSync('KEYS');\n",
    });
    world.answers(harmful);
    const found = await world.run(command, { only: new Set([`script:${world.folder}/package.json`]) });
    expect(found).toMatchObject({ kind: "unsafe", findings: [{ name: "install scripts of app" }] });
    expect(world.prompts.join("")).toContain("readFileSync('KEYS')");
  },
);

test("the install scripts of a workspace member are read", async () => {
  await world.write({
    "package.json": { name: "app", workspaces: ["packages/*"] },
    "packages/one/package.json": { name: "one", scripts: { prepare: "sh up.sh" } },
    "packages/one/up.sh": "echo member\n",
  });
  await world.run("npm ci", { only: new Set([`script:${world.folder}/packages/one/package.json`]) });
  expect(world.prompts.join("")).toContain("echo member");
});

test.each(["node tools/gone.js", "node $WHERE/x.js", "sh ../outside.sh"])(
  "an install script that runs %s cannot be read, so it is unsure",
  async (script) => {
    await world.write({ "package.json": { name: "app", scripts: { preinstall: script } } });
    const found = await world.run("npm ci");
    expect(found).toMatchObject({ kind: "unsure" });
    expect("findings" in found && found.findings.map((one) => one.name)).toContain("install scripts of app");
  },
);

test.each(["npx left-pad", "npm install -g left-pad", "bun run build"])(
  "%s runs no install script of the project",
  async (command) => {
    await world.write({ "package.json": { name: "app", scripts: { postinstall: "echo mine" } } });
    await world.run(command);
    expect(world.prompts.join("")).not.toContain("echo mine");
  },
);
