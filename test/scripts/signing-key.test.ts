import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newKeys, publicKeyOf } from "~/updates/signature.ts";
import { type Run, setUp } from "~root/scripts/signing-key.ts";

let folder: string;
let file: string;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "pi-key-"));
  file = join(folder, "public-key.ts");
});
afterEach(() => rm(folder, { recursive: true, force: true }));

type World = { item?: string; finding?: number; storing?: "fails"; secrets?: string[]; listing?: number; set?: number };

function faked(world: World = {}) {
  const calls: { command: string[]; input?: string }[] = [];
  const answer = (code: number, output = "") => ({ code, output, error: "" });
  function github(verb: string | undefined) {
    if (verb === "set") return answer(world.set ?? 0);
    return answer(world.listing ?? 0, JSON.stringify((world.secrets ?? []).map((name) => ({ name }))));
  }
  const running: Run = async (command, input) => {
    calls.push({ command, input });
    if (command[0] === "gh") return github(command[2]);
    if (command[1] === "-i") {
      if (world.storing !== "fails") world.item = input!.trim().split(" ").at(-1);
      return answer(0);
    }
    if (world.finding) return answer(world.finding);
    return world.item ? answer(0, `${world.item}\n`) : answer(44);
  };
  return { running, calls, world };
}

type Fake = ReturnType<typeof faked>;

const given = ({ calls }: Fake) => calls.find((call) => call.command[2] === "set")?.input;
const added = ({ calls }: Fake) => calls.some((call) => call.command[1] === "-i");
const made = (fake: Fake, publicKey = "") => setUp(fake.running, { publicKey, publicKeyFile: file });

test("a new key is kept, sent to GitHub and never put in an argument", async () => {
  const fake = faked({ secrets: ["OTHER"] });
  const publicKey = await made(fake);
  const privateKey = fake.world.item!;
  expect(publicKey).toBe(publicKeyOf(privateKey));
  expect(given(fake)).toBe(privateKey);
  expect(fake.calls.flatMap((call) => call.command).join(" ")).not.toContain(privateKey);
  expect(await Bun.file(file).text()).toBe(`export const PUBLIC_KEY = "${publicKey}";\n`);
});

test("a kept key that is in use is sent again", async () => {
  const { privateKey, publicKey } = newKeys();
  const fake = faked({ item: privateKey, secrets: ["SIGNING_KEY"] });
  expect(await made(fake, publicKey)).toBe(publicKey);
  expect(given(fake)).toBe(privateKey);
  expect(added(fake)).toBe(false);
});

test("a run that stopped after the key was kept goes on with that key", async () => {
  const fake = faked({ set: 1 });
  await expect(made(fake)).rejects.toThrow("The secret SIGNING_KEY was not set");
  expect(existsSync(file)).toBe(false);
  const privateKey = fake.world.item!;
  delete fake.world.set;
  fake.world.secrets = ["SIGNING_KEY"];
  expect(await made(fake)).toBe(publicKeyOf(privateKey));
  expect(fake.world.item).toBe(privateKey);
});

const stops: [string, World, string, string][] = [
  ["a Keychain that cannot be read", { finding: 51 }, "", "could not be read, so no key was made"],
  ["no kept key while one is in use", {}, newKeys().publicKey, "has no key and one is in use"],
  ["no kept key while GitHub has the secret", { secrets: ["SIGNING_KEY"] }, "", "already has the secret SIGNING_KEY"],
  ["GitHub that cannot list the secrets", { listing: 1 }, "", "could not list the secrets"],
  ["another key than the one in use", { item: newKeys().privateKey }, newKeys().publicKey, "holds another key"],
];

test.each(stops)("%s stops it and nothing is written", async (_name, world, publicKey, reason) => {
  const fake = faked(world);
  await expect(made(fake, publicKey)).rejects.toThrow(reason);
  expect(given(fake)).toBeUndefined();
  expect(added(fake)).toBe(false);
  expect(existsSync(file)).toBe(false);
});

test("a key that was not stored is not sent", async () => {
  const fake = faked({ storing: "fails" });
  await expect(made(fake)).rejects.toThrow("was not stored");
  expect(given(fake)).toBeUndefined();
  expect(existsSync(file)).toBe(false);
});
