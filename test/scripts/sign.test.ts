import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isSigned, newKeys } from "~/updates/signature.ts";
import { signArchives } from "~root/scripts/sign.ts";

const keys = newKeys();
let folder: string;
let archives: string[];

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "pi-sign-"));
  archives = ["one.tar.gz", "two.tar.gz"].map((name) => join(folder, name));
  for (const path of archives) await Bun.write(path, `fake ${path}`);
});
afterEach(() => rm(folder, { recursive: true, force: true }));

const signing = (signingKey: string | undefined, named = archives) =>
  signArchives({ version: "1.2.3", archives: named, signingKey, publicKey: keys.publicKey });

test("each archive gets a signature of its own version, name and checksum", async () => {
  await signing(keys.privateKey);
  for (const [index, archive] of ["one.tar.gz", "two.tar.gz"].entries()) {
    const sum = new Bun.CryptoHasher("sha256").update(`fake ${archives[index]}`).digest("hex");
    const signature = await Bun.file(`${archives[index]}.sig`).text();
    expect(signature.endsWith("\n")).toBe(true);
    expect(isSigned({ version: "1.2.3", archive, sum }, signature, keys.publicKey)).toBe(true);
  }
});

test("a key that does not belong to the public key fails", async () => {
  await expect(signing(newKeys().privateKey)).rejects.toThrow("does not match the key in src/updates/public-key.ts");
});

test("no key and no archive fail", async () => {
  await expect(signing(undefined)).rejects.toThrow("SIGNING_KEY is not set.");
  await expect(signing(keys.privateKey, [])).rejects.toThrow("Usage:");
  expect(existsSync(`${archives[0]}.sig`)).toBe(false);
});
