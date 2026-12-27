import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { identifyProgram } from "~/updates/programs.ts";
import { PUBLIC_KEY } from "~/updates/public-key.ts";
import { releaseSources } from "~/updates/releases.ts";
import { newKeys } from "~/updates/signature.ts";
import { dailyCheck, updateNow, type Updating } from "~/updates/updates.ts";
import { until } from "~test/support/background.ts";
import { ARCHIVE, printing, servedReleases } from "~test/support/releases.ts";

const HOUR = 60 * 60 * 1000;

let root: string;
let bin: string;
let home: string;
let path: string;
let time: number;
let github: ReturnType<typeof servedReleases>;

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "pi-updates-")));
  bin = join(root, "bin");
  home = join(root, "home");
  path = join(bin, "slash");
  await mkdir(bin);
  await mkdir(home);
  time = 1_000_000_000;
  github = servedReleases();
});
afterEach(async () => {
  github.stop();
  await chmod(bin, 0o755);
  await rm(root, { recursive: true, force: true });
});

async function installed(version = "0.1.0"): Promise<Updating> {
  await writeFile(path, printing(version));
  await chmod(path, 0o755);
  const program = { ...identifyProgram(path), archive: ARCHIVE, version };
  return { program, directory: home, sources: github.sources, now: () => time };
}

const onDisk = () => readFile(path, "utf8");
const state = () => Bun.file(join(home, "updates.json")).json();
const quietly = { signal: new AbortController().signal, downloading: () => {} };
const update = (updating: Updating) => updateNow(updating, quietly);
const daily = (updating: Updating, mode: "automatic" | "tell" = "automatic", signal = new AbortController().signal) =>
  dailyCheck(updating, mode, signal);
const listsAsked = () => github.asked.filter((request) => request.path === "/releases").length;

async function leftAsItWas(version = "0.1.0") {
  expect(await onDisk()).toBe(printing(version));
  expect(await readdir(bin)).toEqual(["slash"]);
}

test("a newer version takes the place of the program, and the old one is kept", async () => {
  const updating = await installed();
  await github.publish("0.1.1");
  expect(await update(updating)).toEqual({ kind: "installed", version: "0.1.1" });
  expect(await onDisk()).toBe(printing("0.1.1"));
  expect(await readdir(bin)).toEqual(["slash"]);
  expect(await readFile(join(home, "programs", "0.1.0", "slash"), "utf8")).toBe(printing("0.1.0"));
  expect(await state()).toEqual({ installed: "0.1.1", newest: "0.1.1", checkedAt: time });
});

test("a request carries the name slash and nothing about the user", async () => {
  await github.publish("0.1.1");
  await update(await installed());
  expect(github.asked.length).toBe(4);
  for (const { headers } of github.asked) {
    expect(headers["user-agent"]).toBe("slash");
    expect(Object.keys(headers).sort()).toEqual(["accept", "accept-encoding", "connection", "host", "user-agent"]);
  }
});

test("the same version and an older one change nothing", async () => {
  const updating = await installed("0.2.0");
  await github.publish("0.2.0");
  await github.publish("0.1.0");
  expect(await update(updating)).toEqual({ kind: "newest", version: "0.2.0" });
  await leftAsItWas("0.2.0");
  expect(listsAsked()).toBe(github.asked.length);
});

test("a draft is never taken, and a finished version takes no candidate", async () => {
  const updating = await installed();
  await github.publish("0.3.0", { draft: true });
  await github.publish("0.2.0-rc.0");
  expect(await update(updating)).toEqual({ kind: "newest", version: "0.1.0" });
  await leftAsItWas();
});

test("a candidate takes a newer candidate", async () => {
  const updating = await installed("0.1.0-rc.1");
  await github.publish("0.1.0-rc.2");
  expect(await update(updating)).toEqual({ kind: "installed", version: "0.1.0-rc.2" });
});

test("once the program was replaced, its own version is the one to beat", async () => {
  const updating = await installed();
  await github.publish("0.1.1");
  await update(updating);
  const before = github.asked.length;
  expect(await update(updating)).toEqual({ kind: "installed", version: "0.1.1" });
  expect(github.asked.length).toBe(before + 1);
});

describe("a failure leaves the old program and no file behind", () => {
  const failures = [
    ["a damaged download", { sum: "0".repeat(64) }, "damaged"],
    ["a program that does not start", { program: "#!/bin/sh\nexit 1\n" }, "does not start"],
    ["a program of another version", { program: printing("0.9.0") }, "is version 0.9.0, not 0.1.1"],
    ["an archive without the program", { inside: "other" }, "holds no program"],
  ] as const;

  test.each(failures)("%s", async (_name, release, reason) => {
    const updating = await installed();
    await github.publish("0.1.1", release);
    await expect(update(updating)).rejects.toThrow(reason);
    await leftAsItWas();
  });

  test("no connection", async () => {
    const updating = await installed();
    github.stop();
    await expect(update(updating)).rejects.toThrow("Could not reach");
    await leftAsItWas();
  });

  test("a limit of GitHub", async () => {
    const updating = await installed();
    using limited = Bun.serve({ port: 0, fetch: () => new Response("rate limit", { status: 403 }) });
    const sources = { ...updating.sources, releases: limited.url.href };
    await expect(update({ ...updating, sources })).rejects.toThrow("answered 403");
    await leftAsItWas();
  });

  test.skipIf(process.getuid?.() === 0)("a folder that cannot be written", async () => {
    const updating = await installed();
    await github.publish("0.1.1");
    await chmod(bin, 0o555);
    await expect(update(updating)).rejects.toThrow(`slash cannot write in ${bin}, so it did not update.`);
    expect(await daily(updating)).toBeUndefined();
    await leftAsItWas();
  });
});

describe("only a release with the right signature is installed", () => {
  const marker = () => join(root, "started");
  const marking = (version: string) => `#!/bin/sh\necho started >> '${marker()}'\necho ${version}\n`;

  test("a rightly signed one is started and installed", async () => {
    const updating = await installed();
    await github.publish("0.1.1", { program: marking("0.1.1") });
    expect(await update(updating)).toEqual({ kind: "installed", version: "0.1.1" });
    expect(existsSync(marker())).toBe(true);
  });

  async function refused(reason: string, publicKey = github.sources.publicKey) {
    const updating = await installed();
    const sources = { ...updating.sources, publicKey };
    await expect(update({ ...updating, sources })).rejects.toThrow(new Error(`${reason}, so nothing was installed.`));
    await leftAsItWas();
    expect(existsSync(marker())).toBe(false);
  }

  test("no signature", async () => {
    await github.publish("0.1.1", { program: marking("0.1.1"), signed: "not" });
    await refused("The release is not signed");
  });

  const wrong = [
    ["of another version, as an old release under a new number", { version: "0.1.0" }],
    ["of another archive name", { archive: "slash-other.tar.gz" }],
    ["by another key", { privateKey: newKeys().privateKey }],
  ] as const;

  test.each(wrong)("a signature %s", async (_name, signed) => {
    await github.publish("0.1.1", { program: marking("0.1.1"), signed });
    await refused("The signature of the download is not right");
  });

  const unreadable = [
    ["that is empty", ""],
    ["that is too short", "c2hvcnQ="],
    ["that is not base64", "not a signature!"],
  ] as const;

  test.each(unreadable)("a signature %s", async (_name, text) => {
    await github.publish("0.1.1", { program: marking("0.1.1"), signed: { text } });
    await refused("The signature of the download is not right");
  });

  test("a program that has no public key yet", async () => {
    await github.publish("0.1.1", { program: marking("0.1.1") });
    await refused("The signature of the download is not right", "");
  });

  test("a changed archive with a new checksum and the old signature", async () => {
    await github.publish("0.1.1");
    await github.publish("0.1.1", { program: marking("0.1.1"), signed: "as before" });
    await refused("The signature of the download is not right");
  });
});

test("a signature that cannot be asked for is not called missing", async () => {
  const updating = await installed();
  await github.publish("0.1.1");
  using proxy = Bun.serve({
    port: 0,
    fetch(request) {
      const { pathname } = new URL(request.url);
      if (pathname.endsWith(".sig")) return new Response("Broken", { status: 500 });
      return fetch(new URL(pathname, github.sources.releases));
    },
  });
  const download = `${proxy.url.href}download`;
  const sources = { ...updating.sources, download };
  await expect(update({ ...updating, sources })).rejects.toThrow("answered 500");
  await leftAsItWas();
});

test("a stopped download removes its files and does not use up the check of the day", async () => {
  const updating = await installed();
  await github.publish("0.1.1", { stalls: true });
  const aborting = new AbortController();
  const checked = daily(updating, "automatic", aborting.signal);
  await until(async () => (await readdir(bin)).length > 1 || undefined);
  aborting.abort();
  expect(await checked).toBeUndefined();
  await leftAsItWas();
  expect(existsSync(join(home, "updates.json"))).toBe(false);
});

test("while one chat downloads, another leaves it to it, and / update waits for it", async () => {
  const updating = await installed();
  await github.publish("0.1.1", { stalls: true });
  const first = new AbortController();
  const checked = daily(updating, "automatic", first.signal);
  await until(async () => (await readdir(bin)).length > 1 || undefined);
  expect(await daily(updating)).toBeUndefined();
  expect(listsAsked()).toBe(1);
  const waiting = update(updating);
  await github.publish("0.1.1");
  first.abort();
  await checked;
  expect(await waiting).toEqual({ kind: "installed", version: "0.1.1" });
});

test("the daily check asks once a day, also after a failure", async () => {
  const updating = await installed();
  await github.publish("0.1.1", { sum: "0".repeat(64) });
  await daily(updating);
  time += 23 * HOUR;
  await daily(updating);
  expect(listsAsked()).toBe(1);
  await github.publish("0.1.1");
  time += HOUR;
  expect(await daily(updating)).toEqual({ kind: "ready", version: "0.1.1" });
  expect(listsAsked()).toBe(2);
});

test("a damaged state file counts as never checked", async () => {
  const updating = await installed();
  for (const damaged of ["{", '{"checkedAt":"today"}', `{"checkedAt":${time},"installed":"../x"}`]) {
    await writeFile(join(home, "updates.json"), damaged);
    await daily(updating);
  }
  expect(listsAsked()).toBe(3);
});

test("a check at a time that has not come yet does not stop later checks", async () => {
  const updating = await installed();
  await writeFile(join(home, "updates.json"), JSON.stringify({ checkedAt: time + 100 * HOUR }));
  await daily(updating);
  expect(listsAsked()).toBe(1);
});

test("with tell, a newer version is named all day and not downloaded", async () => {
  const updating = await installed();
  await github.publish("0.1.1");
  expect(await daily(updating, "tell")).toEqual({ kind: "out", version: "0.1.1" });
  expect(await daily(updating, "tell")).toEqual({ kind: "out", version: "0.1.1" });
  expect(github.asked.length).toBe(1);
  await leftAsItWas();
});

test("a program that was put back by hand is not said to be ready", async () => {
  await github.publish("0.1.1");
  await update(await installed());
  expect(await daily(await installed())).toBeUndefined();
});

test("the daily check removes what an earlier download left long ago, with nothing to download", async () => {
  const updating = await installed();
  const abandoned = join(bin, ".slash-update-old");
  const recent = join(bin, ".slash-update-new");
  await mkdir(abandoned);
  await mkdir(recent);
  const longAgo = new Date(Date.now() - 2 * HOUR);
  await utimes(abandoned, longAgo, longAgo);
  await daily(updating);
  expect((await readdir(bin)).sort()).toEqual([".slash-update-new", "slash"]);
});

test.skipIf(process.getuid?.() !== 0)("root does not keep the owner that the archive names", async () => {
  const updating = await installed();
  await github.publish("0.1.1", { owner: 12345 });
  await update(updating);
  expect((await stat(path)).uid).toBe(0);
});

describe("an answer that is larger than any release is refused", () => {
  const endless = (bytes: number) => {
    const block = new Uint8Array(64 * 1024);
    let left = bytes;
    return new Response(
      new ReadableStream({
        pull(stream) {
          if (left <= 0) return stream.close();
          left -= block.length;
          stream.enqueue(block);
        },
      }),
    );
  };

  const answers = [
    ["list of releases", "/releases", 5 * 1024 * 1024],
    ["checksum", ".sha256", 1024],
    ["download", ".tar.gz", 300 * 1024 * 1024],
    ["signature", ".sig", 1024],
  ] as const;

  test.each(answers)(
    "the %s",
    async (_name, ending, most) => {
      const updating = await installed();
      await github.publish("0.1.1");
      using proxy = Bun.serve({
        port: 0,
        fetch(request) {
          const { pathname } = new URL(request.url);
          if (pathname.endsWith(ending)) return endless(most + 1);
          return fetch(new URL(pathname, github.sources.releases));
        },
      });
      const base = proxy.url.href.replace(/\/$/, "");
      const sources = { ...github.sources, releases: `${base}/releases`, download: `${base}/download` };
      await expect(update({ ...updating, sources })).rejects.toThrow("sent more than");
      await leftAsItWas();
    },
    60_000,
  );
});

test("the releases and downloads come from GitHub unless the install names others", () => {
  expect(releaseSources({})).toEqual({
    releases: "https://api.github.com/repos/eznix86/slash/releases?per_page=100",
    download: "https://github.com/eznix86/slash/releases/download",
    publicKey: PUBLIC_KEY,
  });
  const named = { SLASH_RELEASES_URL: "a", SLASH_DOWNLOAD_URL: "b", SLASH_PUBLIC_KEY: "c", PUBLIC_KEY: "c" };
  expect(releaseSources(named)).toEqual({ releases: "a", download: "b", publicKey: PUBLIC_KEY });
});
