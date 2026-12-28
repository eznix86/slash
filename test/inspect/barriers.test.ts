import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync } from "node:fs";
import { chmod, readFile } from "node:fs/promises";
import { delimiter, dirname, join } from "node:path";
import { manifestIn } from "~/inspect/files.ts";
import { inspecting } from "~test/support/inspecting.ts";
import type { Packages } from "~test/support/registry.ts";

setDefaultTimeout(30_000);

let world: Awaited<ReturnType<typeof inspecting>>;
const outer = { ...process.env };
afterEach(async () => {
  for (const name of Object.keys(process.env)) if (!(name in outer)) delete process.env[name];
  Object.assign(process.env, outer);
  await world.remove();
});

async function start(packages: Packages = {}, manifest: object = {}) {
  world = await inspecting(packages);
  await world.write({ "package.json": { name: "app", version: "1.0.0", ...manifest } });
  return world;
}

async function program(name: string, script: string) {
  const path = join(world.root, "bin", name);
  await world.write({ [`../bin/${name}`]: `#!/bin/sh\n${script}\n` });
  await chmod(path, 0o755);
  process.env.PATH = `${join(world.root, "bin")}${delimiter}${process.env.PATH}`;
}

const spyOnGit = () => program("git", `echo ran >> ${join(world.root, "git-ran")}; exit 1`);

const managers = ["npm install", "bun add", ...(Bun.which("pnpm") ? ["pnpm add"] : [])];
const git = "git+http://127.0.0.1:1/x.git";

test.each(managers)("%s does not fetch what a package takes from git or an address", async (command) => {
  await start({ byGit: { "1.0.0": {} } });
  world.registry.packages.aaa = { "1.0.0": { dependencies: { deep: git } } };
  world.registry.packages.bbb = { "1.0.0": { dependencies: { deep: `${world.registry.url}/elsewhere.tgz` } } };
  await spyOnGit();
  expect((await world.run(`${command} aaa`)).kind).toBe("unsure");
  expect((await world.run(`${command} bbb`)).kind).toBe("unsure");
  expect(existsSync(join(world.root, "git-ran"))).toBe(false);
  expect(world.registry.requests).not.toContain("elsewhere.tgz");
});

test.each([
  ["overrides", "npm install aaa", { overrides: { deep: git } }],
  ["nested overrides", "npm install aaa", { overrides: { aaa: { deep: git } } }],
  ["resolutions", "bun add aaa", { resolutions: { deep: git } }],
  ["a catalog", "bun add aaa", { workspaces: { packages: [], catalog: { deep: git } } }],
  ["pnpm overrides", "bun add aaa", { pnpm: { overrides: { deep: git } } }],
])("a git address in %s is not handed to the manager and is unsure", async (_name, command, manifest) => {
  await start({ aaa: { "1.0.0": { dependencies: { deep: "^1.0.0" } } }, deep: { "1.0.0": {} } }, manifest);
  await spyOnGit();
  const result = await world.run(command);
  expect(result.kind).toBe("unsure");
  expect(JSON.stringify(result)).toContain("public registry");
  expect(existsSync(join(world.root, "git-ran"))).toBe(false);
});

const flags = 'printf "allow-git\\nallow-remote\\nallow-file\\nallow-directory\\n"';

test("a manager gets an empty home, never the person's own", async () => {
  await start({ aaa: { "1.0.0": {} } });
  const seen = join(world.root, "home-seen");
  await program(
    "npm",
    `case "$1" in config) ${flags};; *) ls -A "$HOME" > ${seen}; echo "$HOME" >> ${seen}; exit 1;; esac`,
  );
  await world.run("npm install aaa");
  const lines = (await readFile(seen, "utf8")).trim().split("\n");
  expect(lines.at(-1)).not.toBe(outer.HOME);
  expect(lines).not.toContain(".npmrc");
});

test("a manager that cannot forbid git and remote dependencies is refused", async () => {
  await start({ aaa: { "1.0.0": {} } });
  await program("npm", `case "$1" in config) echo "audit = true";; *) echo ran > ${join(world.root, "ran")};; esac`);
  expect(await world.run("npm install aaa")).toMatchObject({
    kind: "unsure",
    findings: [{ finding: "npm cannot forbid git and remote dependencies, so it is not asked" }],
  });
  expect(existsSync(join(world.root, "ran"))).toBe(false);
});

const mirror = "npm.corp.invalid";
const says = `it comes from ${mirror}, not the public registry`;

test.each([
  ["the project .npmrc", "npm install @corp/thing", { ".npmrc": `@corp:registry=https://${mirror}/\n` }],
  ["the project .npmrc for all", "npm install thing", { ".npmrc": `registry=https://${mirror}/\n` }],
  ["bunfig.toml", "bun add thing", { "bunfig.toml": `[install]\nregistry = "https://${mirror}/"\n` }],
  [
    "a scope in bunfig.toml",
    "bun add @corp/thing",
    { "bunfig.toml": `[install.scopes]\ncorp = { url = "https://${mirror}/" }\n` },
  ],
  ["a .yarnrc", "yarn add thing", { ".yarnrc": `registry "https://${mirror}/"\n` }],
  [
    "a .yarnrc.yml",
    "yarn add @corp/thing",
    { ".yarnrc.yml": `npmScopes:\n  corp:\n    npmRegistryServer: "https://${mirror}"\n` },
  ],
  ["the command", `npm_config_registry=https://${mirror} npm install thing`, {}],
  ["an export before it", `export NPM_CONFIG_REGISTRY=https://${mirror}; npx thing`, {}],
  ["a runner flag", `npx --registry=https://${mirror} thing`, {}],
  ["a scope flag", `npm install --@corp:registry=https://${mirror} @corp/thing`, {}],
])("another server named by %s is unsure", async (_name, command, files) => {
  await start({ thing: { "1.0.0": {} }, "@corp/thing": { "1.0.0": {} } });
  await world.write(files);
  expect(await world.run(command)).toMatchObject({ kind: "unsure", findings: [{ finding: says }] });
  expect(world.registry.downloads()).toEqual([]);
});

test.each(["npm_config_userconfig", "npm_config_registry"])(
  "another server named through %s is unsure",
  async (name) => {
    await start({ thing: { "1.0.0": {} } });
    await world.write({ "../user-npmrc": `registry=https://${mirror}/\n//${mirror}/:_authToken=made-up-token\n` });
    process.env[name] = name === "npm_config_registry" ? `https://${mirror}` : join(world.root, "user-npmrc");
    const result = await world.run("npm install thing");
    expect(result).toMatchObject({ kind: "unsure", findings: [{ finding: says }] });
    expect(JSON.stringify(result)).not.toContain("made-up-token");
  },
);

test("a scope of the public registry is read when only the default server is another one", async () => {
  await start({ "@open/thing": { "1.0.0": {} } });
  await world.write({ ".npmrc": `registry=https://${mirror}/\n@open:registry=https://registry.npmjs.org/\n` });
  expect((await world.run("npm install @open/thing")).kind).toBe("safe");
});

test.each(managers)("%s is unsure when a dependency cannot be looked up, even an optional one", async (command) => {
  await start({ aaa: { "1.0.0": { optionalDependencies: { gone: "1.0.0" } } } });
  expect((await world.run(`${command} aaa`)).kind).toBe("unsure");
});

test("a dependency written as owner/repo counts as one from a URL", () => {
  const manifest = JSON.stringify({ dependencies: { deep: "someone/repo", fine: "^1.0.0" } });
  const files = new Map([["package.json", { text: manifest, binary: false, size: 1, isCut: false }]]);
  world = { remove: async () => {} } as typeof world;
  expect(manifestIn(files).remote).toEqual(["deep -> someone/repo"]);
});

test.each(managers)("%s never asks the public registry for a name of another one", async (command) => {
  await start({ aaa: { "1.0.0": {} } }, { dependencies: { "@corp/secret": "^1.0.0" } });
  await world.write({ ".npmrc": `@corp:registry=https://${mirror}/\n` });
  const result = await world.run(`${command} aaa`);
  expect(result.kind).toBe("unsure");
  expect(JSON.stringify(result)).toContain(says);
  expect(world.registry.requests.join()).not.toContain("secret");
});

test("a lock entry that the public registry does not know is not reported on", async () => {
  await start();
  await world.write({
    "package-lock.json": {
      lockfileVersion: 3,
      packages: {
        "node_modules/secret-thing": {
          version: "1.0.0",
          resolved: `${world.registry.url}/secret-thing/-/secret-thing-1.0.0.tgz`,
          integrity: "sha512-x",
        },
      },
    },
  });
  expect((await world.run("npm ci")).kind).toBe("unsure");
  expect(world.registry.requests).not.toContain("v1/querybatch");
});

test("an npm inside the project is never the one that is asked", async () => {
  await start();
  const marker = join(world.root, "planted-ran");
  const planted = join(world.folder, "node_modules", ".bin", "npm");
  await world.write({ "node_modules/.bin/npm": `#!/bin/sh\necho ran > ${marker}\n` });
  await chmod(planted, 0o755);
  const install = { manager: "npm", folder: world.folder };
  const asking = `await (await import("~/inspect/registries.ts")).registriesOf(${JSON.stringify(install)}, "${world.folder}", "${world.root}")`;
  const env = { ...process.env, PATH: `${dirname(planted)}${delimiter}${process.env.PATH}` };
  const root = join(import.meta.dir, "..", "..");
  expect(await Bun.spawn([process.execPath, "-e", asking], { cwd: root, env }).exited).toBe(0);
  expect(existsSync(marker)).toBe(false);
});
