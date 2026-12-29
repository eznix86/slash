import { restoreEnv } from "~test/support/restore-env.ts";
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { type Machines, machinesFrom } from "~/agent/machines/open-machines.ts";
import { MACHINE_SEARCHES } from "~/agent/machines/search.ts";
import { startSshd } from "~test/support/sshd.ts";

setDefaultTimeout(30_000);

let sshd: Awaited<ReturnType<typeof startSshd>>;
let machines: Machines;
let folder: string;
const before = process.env.SLASH_SSH_CONFIG;

beforeAll(async () => {
  sshd = await startSshd();
  process.env.SLASH_SSH_CONFIG = sshd.config;
  folder = await realpath(await mkdtemp(join(tmpdir(), "search-")));
  await mkdir(join(folder, "real/node_modules/pkg"), { recursive: true });
  await writeFile(join(folder, "real/a.ts"), "needle\n");
  await writeFile(join(folder, "real/node_modules/pkg/b.ts"), "needle\n");
  await symlink("real", join(folder, "linked"));
  await writeFile(join(folder, "many"), `${"needle ".repeat(30)}\n`.repeat(30_000));
  machines = machinesFrom([
    { host: "alpha", folder },
    { host: "alpha", name: "linked", folder: join(folder, "linked") },
  ]);
});

afterAll(async () => {
  machines.close();
  restoreEnv("SLASH_SSH_CONFIG", before);
  await sshd.stop();
  await rm(folder, { recursive: true, force: true });
});

async function searched(kind: keyof typeof MACHINE_SEARCHES, search: object, machine = "alpha") {
  const env = await machines.env(machine, context);
  const { output } = await MACHINE_SEARCHES[kind](env, search, context);
  return output[0]!.text.split("\n");
}

test("a start folder that is a link is searched", async () => {
  expect(await searched("find", { path: "linked" })).toEqual(["linked/a.ts"]);
  expect(await searched("grep", { path: "linked", pattern: "needle" })).toEqual(["linked/a.ts:1:needle"]);
  expect(await searched("find", {}, "linked")).toEqual(["a.ts"]);
  expect(await searched("grep", { pattern: "needle" }, "linked")).toEqual(["a.ts:1:needle"]);
});

test("a search that starts in a skipped folder finds what is there", async () => {
  const path = "real/node_modules";
  expect(await searched("find", { path })).toEqual(["real/node_modules/pkg/b.ts"]);
  expect(await searched("grep", { path, pattern: "needle" })).toEqual(["real/node_modules/pkg/b.ts:1:needle"]);
});

test("a list that is cut says that it is incomplete", async () => {
  const lines = await searched("grep", { path: "many", pattern: "needle" });
  expect(lines.at(-1)).toBe("[Incomplete: alpha gave more than 4 MB. Search a smaller folder.]");
});
