import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { SERVICE_IDS, SERVICES } from "~/agent/web/services/table.ts";
import { createProject } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);

const KEY = "0f3c9a52-7b1e-4d2a-9c41-private";

let project: Awaited<ReturnType<typeof createProject>>;
beforeEach(async () => {
  project = await createProject();
});
afterEach(() => project.remove());

const settings = (...words: string[]) => project.run("report", ["settings", ...words]);
const everyFile = async () => {
  const files = new Bun.Glob("**/*").scan({ cwd: project.home, absolute: true, dot: true });
  return (await Array.fromAsync(files, async (file) => `${file}\n${await Bun.file(file).text()}`)).join("\n");
};

test("in a script the services are listed, turned off and on", async () => {
  const listed = () => settings("web-search").then(({ stdout }) => stdout);
  expect(await listed()).toBe(SERVICE_IDS.map((id) => `${id}\ton\tfree\n`).join(""));

  const off = await settings("web-search", "exa", "off");
  expect(off.stdout + off.stderr).toContain(`web-search: ${SERVICES.length - 1} services`);
  expect(await listed()).toStartWith("exa\toff\tfree\n");
  expect((await project.saved()).webSearchOff).toEqual(["exa"]);

  await settings("web-search", "exa", "on");
  expect(await listed()).toStartWith("exa\ton\tfree\n");
});

test("the last service that is on cannot be turned off", async () => {
  await project.save({ webSearchOff: SERVICE_IDS.slice(1) });

  const refused = await settings("web-search", "exa", "off");
  expect(refused.exitCode).toBe(1);
  expect(refused.stderr).toContain("At least one search service stays on");
  expect((await project.saved()).webSearchOff).toEqual(SERVICE_IDS.slice(1));
  expect((await settings("web-search")).stdout).toContain("exa\ton\tfree");
});

test.each([[[KEY]], [["exa", KEY]], [["exa", "key", KEY]]])(
  "a typed key %p is neither used nor shown",
  async (words) => {
    const run = await settings("web-search", ...words);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain("That looks like a key");
    expect(run.stdout + run.stderr).not.toContain(KEY);
    expect(await everyFile()).not.toContain(KEY);
  },
);

test("a key typed after the command in a chat goes to no model", async () => {
  const run = startInTerminal(project, ["-i"], { FAUX_SCRIPT: "chat" });
  await run.shows("Ask anything");
  run.type(`/settings web-search exa ${KEY}\r`);
  await run.shows("That looks like a key");
  await run.shows("Ask anything", 2);
  run.type("\x1b");
  expect(await run.child.exited).toBe(0);
  expect(await everyFile()).not.toContain(KEY);
});

async function openServices(size?: { columns: number; rows: number }) {
  const run = startInTerminal(project, ["settings"], {}, size);
  await run.shows("↑↓ select");
  while (!run.display().includes("› Web search")) {
    const shown = run.screen().length;
    run.type("\x1b[B");
    while (run.screen().length === shown) await Bun.sleep(10);
  }
  run.type("\r");
  await run.shows("space on or");
  return run;
}

async function leave(run: Awaited<ReturnType<typeof openServices>>) {
  run.type("\x1b");
  while (run.display().includes("space on or")) await Bun.sleep(20);
  run.type("\x1b");
  expect(await run.child.exited).toBe(0);
}

test("a key is added in a hidden question, kept in its own private file, and removed again", async () => {
  const run = await openServices();
  run.type("\r");
  await run.shows("Add a key");
  run.type("\r");
  await run.shows("API key for Exa");
  run.type(`${KEY}\r`);
  await run.shows("on · your key");

  const keys = join(project.home, "search-keys.json");
  expect((await project.read("search-keys.json")).exa.key).toBe(KEY);
  expect((await stat(keys)).mode & 0o777).toBe(0o600);
  expect(await Bun.file(join(project.home, "settings.json")).text()).not.toContain(KEY);
  expect((await settings("web-search")).stdout).toStartWith("exa\ton\tkey\n");

  run.type("\r");
  await run.shows("Replace the key");
  run.type("\x1b[B\r");
  while (!run.display().includes("› Exa        on · free")) await Bun.sleep(20);
  expect(await project.read("search-keys.json")).toEqual({});
  expect(run.screen()).not.toContain(KEY);
  await leave(run);
});

test("space turns a service off, and the settings list says how many are on", async () => {
  const run = await openServices();
  run.type(" ");
  await run.shows("› Exa        off");
  run.type("\x1b");
  await run.shows(`${SERVICES.length - 1} services`);
  run.type("\x1b");
  expect(await run.child.exited).toBe(0);
});

test("a pause is shown, and a new key ends it", async () => {
  const until = Date.now() + 25 * 60_000;
  const pause = { why: "limit", failures: 1, at: 0, until };
  await Bun.write(join(project.home, "search-pauses.json"), JSON.stringify({ exa: pause }));
  expect((await settings("web-search")).stdout).toStartWith("exa\ton\tfree\tlimit reached, again in 25 min\n");

  const run = await openServices();
  run.type("\r");
  await run.shows("Add a key");
  run.type("\r");
  await run.shows("API key for Exa");
  run.type(`${KEY}\r`);
  await run.shows("on · your key");

  expect(await project.read("search-pauses.json")).toEqual({});
  await leave(run);
});

test("turning a service on ends its pause", async () => {
  const hash = new Bun.CryptoHasher("sha256").update(KEY).digest("hex");
  await Bun.write(join(project.home, "search-keys.json"), JSON.stringify({ exa: { type: "api_key", key: KEY } }));
  await Bun.write(join(project.home, "search-pauses.json"), JSON.stringify({ exa: { why: "key", hash } }));
  expect((await settings("web-search")).stdout).toStartWith("exa\ton\tkey\tkey refused\n");

  await settings("web-search", "exa", "on");

  expect(await project.read("search-pauses.json")).toEqual({});
});

test("at 30 columns the list of services fits", async () => {
  const size = { columns: 30, rows: 30 };
  const run = await openServices(size);
  for (const { name } of SERVICES) expect(run.display()).toContain(name);
  expect(
    run
      .display()
      .split("\n")
      .every((line) => Bun.stringWidth(line) <= size.columns),
  ).toBe(true);
  await leave(run);
});

test.each(["{", '{"exa":{"type":"api_key"}}'])(
  "with a damaged key file %p the settings still work",
  async (content) => {
    await Bun.write(join(project.home, "search-keys.json"), content);

    expect((await settings()).stdout).toContain("web-search\tkey file damaged\n");
    expect((await settings("chat", "on")).exitCode).toBe(0);
    const listed = await settings("web-search");
    expect(listed.stdout).toStartWith("exa\ton\tkey file damaged\n");
    expect(listed.stderr).toContain("search-keys.json is damaged. Fix it, or delete it and add the keys again");

    const run = await openServices();
    await run.shows("search-keys.json is damaged");
    await leave(run);
  },
);
