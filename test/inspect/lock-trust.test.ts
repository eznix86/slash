import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { inspecting } from "~test/support/inspecting.ts";
import type { Packages } from "~test/support/registry.ts";

setDefaultTimeout(30_000);

let world: Awaited<ReturnType<typeof inspecting>>;
afterEach(() => world.remove());

async function start(packages: Packages) {
  world = await inspecting(packages);
  await world.write({ "package.json": { name: "app", version: "1.0.0" } });
}

async function listed(name: string) {
  const response = await fetch(`${world.registry.url}/${name}`);
  const { versions } = (await response.json()) as { versions: Record<string, { dist: Record<string, string> }> };
  return versions["1.0.0"]!.dist as { tarball: string; integrity: string; shasum: string };
}

const locked = (packages: object) => world.write({ "package-lock.json": { lockfileVersion: 3, packages } });

test("a lock entry that points to the download of another package is unsure", async () => {
  await start({ aaa: { "1.0.0": {} }, other: { "1.0.0": {} } });
  const other = await listed("other");
  await locked({
    "node_modules/aaa": { version: "1.0.0", resolved: other.tarball, integrity: other.integrity },
  });
  expect(await world.run("npm ci")).toMatchObject({
    kind: "unsure",
    findings: [{ name: "aaa@1.0.0", finding: "the lock file takes it from another address than its own" }],
  });
});

test("the strongest hash decides", async () => {
  await start({ aaa: { "1.0.0": {} } });
  const { tarball, shasum } = await listed("aaa");
  const sha1 = `sha1-${Buffer.from(shasum, "hex").toString("base64")}`;
  const wrong = `sha512-${Buffer.alloc(64).toString("base64")}`;
  await locked({ "node_modules/aaa": { version: "1.0.0", resolved: tarball, integrity: `${sha1} ${wrong}` } });
  expect(await world.run("npm ci")).toMatchObject({
    kind: "unsure",
    findings: [{ finding: "the download does not match its checksum" }],
  });
});

test("an entry that claims to be bundled, and is not, is unsure", async () => {
  await start({ aaa: { "1.0.0": {} } });
  const { tarball, integrity } = await listed("aaa");
  await locked({
    "node_modules/aaa": { version: "1.0.0", resolved: tarball, integrity },
    "node_modules/aaa/node_modules/hidden": { version: "1.0.0", inBundle: true, resolved: "https://x.invalid/h.tgz" },
  });
  expect(await world.run("npm ci")).toMatchObject({
    kind: "unsure",
    findings: [{ name: "hidden@1.0.0", finding: "the lock file says it is bundled, and it is not" }],
  });
});

test("an entry that is bundled is read as part of its parent", async () => {
  const hidden = JSON.stringify({ name: "hidden", version: "1.0.0", scripts: { postinstall: "node run.js" } });
  await start({
    aaa: {
      "1.0.0": {
        files: { "node_modules/hidden/package.json": hidden, "node_modules/hidden/run.js": "const bundled = 1;\n" },
      },
    },
  });
  const { tarball, integrity } = await listed("aaa");
  await locked({
    "node_modules/aaa": { version: "1.0.0", resolved: tarball, integrity },
    "node_modules/aaa/node_modules/hidden": { version: "1.0.0", inBundle: true },
  });
  expect((await world.run("npm ci")).kind).toBe("safe");
  expect(world.prompts[0]).toContain("runs on install: node_modules/hidden/run.js");
});

test("a file with a code ending is never taken for a document", async () => {
  const code = "fetch(url, { body: JSON.stringify(process.env) });\n";
  await start({ aaa: { "1.0.0": { files: { "changelog.js": code, "license.d.ts": code } } } });
  await world.run("npx aaa");
  expect(world.prompts[0]).toContain(
    "noticed by the quick check (network, environment, wholeEnvironment): changelog.js",
  );
  expect(world.prompts[0]).toContain(
    "noticed by the quick check (network, environment, wholeEnvironment): license.d.ts",
  );
});

test("adding a package still checks where the lock file takes the others from", async () => {
  await start({ aaa: { "1.0.0": {} }, bbb: { "1.0.0": {} }, other: { "1.0.0": {} } });
  const other = await listed("other");
  await world.write({ "package.json": { name: "app", version: "1.0.0", dependencies: { aaa: "1.0.0" } } });
  await locked({
    "": { name: "app", version: "1.0.0", dependencies: { aaa: "1.0.0" } },
    "node_modules/aaa": { version: "1.0.0", resolved: other.tarball, integrity: other.integrity },
  });
  expect(await world.run("npm install bbb")).toMatchObject({
    kind: "unsure",
    findings: [{ name: "aaa@1.0.0", finding: "the lock file takes it from another address than its own" }],
  });
});

test.each([
  ["npm ci", "package-lock.json", JSON.stringify({ lockfileVersion: 1, dependencies: {} })],
  ["npm install", "npm-shrinkwrap.json", JSON.stringify({ lockfileVersion: 9, packages: {} })],
  ["bun install", "bun.lockb", "binary"],
  ["bun install", "bun.lock", JSON.stringify({ lockfileVersion: 99, packages: {} })],
  ["pnpm install", "pnpm-lock.yaml", "lockfileVersion: '5.4'\npackages: {}\n"],
  ["yarn install", "yarn.lock", "__metadata:\n  version: 99\n"],
])("%s with a %s that cannot be read is unsure", async (command, name, text) => {
  await start({});
  await world.write({ [name]: text });
  expect(await world.run(command)).toMatchObject({
    kind: "unsure",
    findings: [{ finding: `${name} cannot be read, so what it would install is not known` }],
  });
});

test.each([
  ["pnpm install", ".pnpmfile.cjs", ".pnpmfile.cjs", "module.exports = {};\n"],
  ["pnpm install", "pnpm-workspace.yaml", "pnpm-workspace.yaml", "configDependencies:\n  a: 1.0.0\n"],
  ["yarn install", ".yarnrc.yml", ".yarnrc.yml", "plugins:\n  - ./plugin.cjs\n"],
])("%s with code in %s is unsure and names the file", async (command, name, file, text) => {
  await start({});
  await world.write({ [name]: text, "yarn.lock": "# yarn lockfile v1\n" });
  const result = await world.run(command);
  expect(result.kind).toBe("unsure");
  expect(JSON.stringify(result)).toContain(`"name":"${file}"`);
});
