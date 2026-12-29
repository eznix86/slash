import { restoreEnv } from "~test/support/restore-env.ts";
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context, withAbortSignal } from "@earendil-works/chord/context";
import { FAILED, fileScript, writeBody } from "~/machines/scripts.ts";
import { type Machines, machinesFrom } from "~/agent/machines/open-machines.ts";
import { openConnections } from "~/machines/connections.ts";
import { startSshd } from "~test/support/sshd.ts";

setDefaultTimeout(20_000);

let sshd: Awaited<ReturnType<typeof startSshd>>;
let machines: Machines;
let folder: string;
const before = process.env.SLASH_SSH_CONFIG;

beforeAll(async () => {
  sshd = await startSshd();
  process.env.SLASH_SSH_CONFIG = sshd.config;
  folder = await realpath(await mkdtemp(join(tmpdir(), "remote-")));
  machines = machinesFrom([{ host: "alpha", folder }, { host: "beta" }, { host: "stranger" }, { host: "shut" }]);
});

afterAll(async () => {
  machines.close();
  restoreEnv("SLASH_SSH_CONFIG", before);
  await sshd.stop();
  await rm(folder, { recursive: true, force: true });
});

const alpha = () => machines.env("alpha", context);

async function run(command: string | readonly string[], options: { timeout?: number; signal?: AbortSignal } = {}) {
  let output = "";
  const env = await alpha();
  const result = await env.exec(
    command,
    { timeout: options.timeout, onOutput: (text) => (output += text) },
    options.signal ? withAbortSignal(options.signal, context) : context,
  );
  return { result, output };
}

async function ended(pids: number[]) {
  const isAlive = (pid: number) => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };
  const deadline = Date.now() + 5000;
  while (pids.some(isAlive) && Date.now() < deadline) await Bun.sleep(20);
  return !pids.some(isAlive);
}

async function pidsIn(file: string, count: number) {
  for (;;) {
    const text = await readFile(join(folder, file), "utf8").catch(() => "");
    const pids = text.split("\n").filter(Boolean).map(Number);
    if (pids.length >= count) return pids;
    await Bun.sleep(20);
  }
}

const family = (file: string) => `echo $$ > ${file}; sleep 60 & echo $! >> ${file}; wait`;

test("output, exit codes and the start folder come from the machine", async () => {
  const { result, output } = await run("pwd; echo problem >&2; exit 3");
  expect(output).toBe(`${folder}\nproblem\n`);
  expect(result).toEqual({ ok: true, value: { exitCode: 3 } });
  expect((await run("exit 255")).result).toEqual({ ok: true, value: { exitCode: 255 } });
});

test("output past the limits is kept whole in a file here", async () => {
  const env = await alpha();
  const result = await env.exec("seq 5000", { spill: { afterBytes: 1000, afterLines: 100 } }, context);
  const path = result.ok ? result.value.spillPath! : "";
  expect((await readFile(path, "utf8")).split("\n")).toHaveLength(5001);
  await rm(path);
});

test("standard input of a command is closed", async () => {
  expect((await run("cat; echo done", { timeout: 5 })).output).toBe("done\n");
});

test("each argument arrives as one word, whatever it holds", async () => {
  const words = ["a b", "it's", 'say "no"', "$(echo no)", "`no`", "two\nlines", "-n", "back\\slash", "*", ""];
  const { output } = await run(["printf", "[%s]", ...words]);
  expect(output).toBe(words.map((word) => `[${word}]`).join(""));
});

test("bytes go there and back unchanged in files with hard names", async () => {
  const env = await alpha();
  const bytes = new Uint8Array(256 * 4).map((_, at) => at % 256);
  for (const name of ["with space.bin", 'it\'s "q"', "-dash", "two\nlines", "deep/$HOME/*"]) {
    expect((await env.writeFile(name, bytes, context)).ok).toBe(true);
    expect(await readFile(join(folder, name))).toEqual(Buffer.from(bytes));
    expect(await env.readBinaryFile(name, context)).toEqual({ ok: true, value: Buffer.from(bytes) });
  }
});

test("a write keeps the mode and a link, and leaves no temporary file", async () => {
  const env = await alpha();
  await mkdir(join(folder, "kept"));
  await writeFile(join(folder, "kept/script"), "old");
  await chmod(join(folder, "kept/script"), 0o751);
  await symlink("script", join(folder, "kept/link"));
  await env.writeFile("kept/link", "new", context);
  expect(await readFile(join(folder, "kept/script"), "utf8")).toBe("new");
  expect((await stat(join(folder, "kept/script"))).mode & 0o777).toBe(0o751);
  expect((await readdir(join(folder, "kept"))).sort()).toEqual(["link", "script"]);
});

test("a write that does not arrive whole leaves the file as it was", async () => {
  await mkdir(join(folder, "cut"));
  const path = join(folder, "cut/file");
  await writeFile(path, "old");
  const script = fileScript(writeBody(path, 10))("end");
  const child = Bun.spawn(["/bin/sh", "-c", script], { stdin: Buffer.from("new"), stdout: "ignore", stderr: "pipe" });
  expect(await new Response(child.stderr).text()).toBe(`\nend ${FAILED.truncated}\n`);
  expect(await readFile(path, "utf8")).toBe("old");
  expect(await readdir(join(folder, "cut"))).toEqual(["file"]);
});

test("a file of 10 MB and 10 MB of output arrive whole", async () => {
  const env = await alpha();
  const big = Buffer.alloc(10 * 1024 * 1024, "0123456789abcdef\n");
  expect((await env.writeFile("big", big, context)).ok).toBe(true);
  const read = await env.readBinaryFile("big", context);
  expect(read.ok && Buffer.from(read.value).equals(big)).toBe(true);
  const { output, result } = await run("cat big");
  expect(output.length).toBe(big.length);
  expect(result.ok).toBe(true);
});

test("a missing file, a folder and a locked file say which it is", async () => {
  const env = await alpha();
  await writeFile(join(folder, "locked"), "x", { mode: 0o000 });
  const codes = await Promise.all(
    ["missing", ".", "locked"].map(async (path) => {
      const read = await env.readTextFile(path, context);
      return read.ok ? "read" : read.error.code;
    }),
  );
  expect(codes).toEqual(["not_found", "is_directory", "permission_denied"]);
  expect((await env.writeFile("locked", "y", context)).ok).toBe(false);
});

describe("a stopped command ends on the machine with its children", () => {
  test("when the run is aborted", async () => {
    const stopper = new AbortController();
    const running = run(family("aborted"), { signal: stopper.signal });
    const pids = await pidsIn("aborted", 2);
    stopper.abort();
    const { result } = await running;
    expect(!result.ok && result.error.code).toBe("aborted");
    expect(await ended(pids)).toBe(true);
  });

  test("when its time is up, even when it ignores TERM", async () => {
    const { result } = await run(`trap '' TERM; ${family("timed")}`, { timeout: 1 });
    expect(!result.ok && result.error.code).toBe("timeout");
    expect(await ended(await pidsIn("timed", 2))).toBe(true);
  });

  test("when the program closes its connections", async () => {
    const own = machinesFrom([{ host: "alpha", folder }]);
    const env = await own.env("alpha", context);
    const running = env.exec(family("closed"), {}, context);
    const pids = await pidsIn("closed", 2);
    own.close();
    await running;
    expect(await ended(pids)).toBe(true);
  });
});

test("a command that leaves a process behind returns, and the process stays", async () => {
  const { result } = await run("sleep 60 & echo $! > left");
  expect(result.ok).toBe(true);
  const [pid] = await pidsIn("left", 1);
  expect(process.kill(pid!, 0)).toBe(true);
  process.kill(pid!, "SIGKILL");
});

test("a lost connection is an error, and the command is not sent again", async () => {
  const lost = run("echo once >> runs; echo $$ > lost; kill -KILL $(ps -o ppid= -p $PPID); sleep 60");
  const { result } = await lost;
  expect(!result.ok && result.error.message).toContain("Lost the connection to alpha");
  expect(await readFile(join(folder, "runs"), "utf8")).toBe("once\n");
  expect(await ended(await pidsIn("lost", 1))).toBe(true);
  expect((await run("echo back")).output).toBe("back\n");
});

test("an abort does not wait for a machine that does not answer", async () => {
  const silent = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  const own = machinesFrom([{ host: `ssh://127.0.0.1:${silent.port}`, name: "silent" }]);
  const stopper = new AbortController();
  setTimeout(() => stopper.abort(), 200);
  const started = performance.now();
  await expect(own.env("silent", withAbortSignal(stopper.signal, context))).rejects.toThrow();
  expect(performance.now() - started).toBeLessThan(3000);
  own.close();
  silent.stop(true);
});

test.each([
  ["stranger", "stranger has an unknown host key. Run ssh stranger once"],
  ["shut", "shut refused the login."],
])("%s is refused with the command to run", async (name, message) => {
  await expect(machines.env(name, context)).rejects.toThrow(message);
});

test("two machines and 20 calls at once all answer", async () => {
  const beta = await machines.env("beta", context);
  const first = await alpha();
  const answers = await Promise.all(
    Array.from({ length: 20 }, async (_, at) => {
      let output = "";
      await [first, beta][at % 2]!.exec(`sleep 0.2; echo ${at}`, { onOutput: (text) => (output += text) }, context);
      return output.trim();
    }),
  );
  expect(answers).toEqual(Array.from({ length: 20 }, (_, at) => String(at)));
  const many = await Promise.all(Array.from({ length: 20 }, (_, at) => run(`sleep 0.2; echo ${at}`)));
  expect(many.map(({ output }) => output.trim())).toEqual(answers);
});

test("a call on an open connection takes well under half a second", async () => {
  await run("true");
  const started = performance.now();
  for (let at = 0; at < 10; at++) await run("true");
  const each = (performance.now() - started) / 10;
  console.log(`one call over the shared connection: ${each.toFixed(0)} ms`);
  expect(each).toBeLessThan(500);
});

test("a login whose shell never answers is given up", async () => {
  const connections = openConnections({ readyWithinMs: 500 });
  try {
    await expect(connections.lease({ host: "stuck", name: "web9" })).rejects.toThrow(
      "web9 did not answer within 0.5 seconds, so nothing was run there. Run ssh stuck once to see why.",
    );
  } finally {
    connections.close();
  }
});

test("a file whose group a new copy would not get is written in place", async () => {
  const groups = Bun.spawnSync(["id", "-G"]).stdout.toString().trim().split(" ").map(Number);
  const file = join(folder, "shared");
  await writeFile(file, "old");
  await chmod(file, 0o640);
  const before = await stat(file);
  const other = groups.find((group) => group !== before.gid)!;
  const otherGroupOnCopy = `cp() { command cp "$@" && chgrp ${other} "$t"; }`;
  const script = fileScript([otherGroupOnCopy, ...writeBody(file, 3)])("mark");
  const child = Bun.spawn(["/bin/sh", "-c", script], { stdin: Buffer.from("new"), stdout: "ignore", stderr: "pipe" });
  expect(await new Response(child.stderr).text()).toContain("mark 0");
  const after = await stat(file);
  expect([await readFile(file, "utf8"), after.gid, after.ino]).toEqual(["new", before.gid, before.ino]);
});
