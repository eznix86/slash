import { restoreEnv } from "~test/support/restore-env.ts";
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context, withAbortSignal } from "@earendil-works/chord/context";
import { type Machines, machinesFrom } from "~/agent/machines/open-machines.ts";
import { fileScript, writeBody } from "~/machines/scripts.ts";
import { startSshd } from "~test/support/sshd.ts";

setDefaultTimeout(20_000);

let sshd: Awaited<ReturnType<typeof startSshd>>;
let machines: Machines;
let folder: string;
const warned: string[] = [];
const before = process.env.SLASH_SSH_CONFIG;

beforeAll(async () => {
  sshd = await startSshd();
  process.env.SLASH_SSH_CONFIG = sshd.config;
  folder = await realpath(await mkdtemp(join(tmpdir(), "files-")));
  machines = machinesFrom([{ host: "alpha", folder }], { warn: (message) => void warned.push(message) });
});

afterAll(async () => {
  machines.close();
  restoreEnv("SLASH_SSH_CONFIG", before);
  await sshd.stop();
  await chmod(join(folder, "shut"), 0o755).catch(() => {});
  await rm(folder, { recursive: true, force: true });
});

const alpha = () => machines.env("alpha", context);

async function appeared(file: string) {
  for (;;) {
    const text = await readFile(join(folder, file), "utf8").catch(() => "");
    if (text.endsWith("\n")) return text.trim();
    await Bun.sleep(20);
  }
}

test("a writable file in a read-only folder is written in place", async () => {
  await mkdir(join(folder, "shut"));
  const path = join(folder, "shut/file");
  await writeFile(path, "old");
  await chmod(path, 0o640);
  await chmod(join(folder, "shut"), 0o555);
  const { ino } = await stat(path);
  const env = await alpha();
  expect(await env.writeFile("shut/file", "new", context)).toEqual({ ok: true, value: undefined });
  expect(await readFile(path, "utf8")).toBe("new");
  expect(await stat(path)).toMatchObject({ ino, mode: 0o100640 });
  expect((await env.writeFile("shut/other", "x", context)).ok).toBe(false);
  await chmod(join(folder, "shut"), 0o755);
});

test("the copy of a secret is out of reach of others from its first byte", async () => {
  await mkdir(join(folder, "secret/bin"), { recursive: true });
  const path = join(folder, "secret/key");
  await writeFile(path, "old", { mode: 0o600 });
  await writeFile(
    join(folder, "secret/bin/cp"),
    `#!/bin/sh\nls -ld "$(dirname "$4")" > ${folder}/seen\nexec /bin/cp "$@"\n`,
    {
      mode: 0o755,
    },
  );
  const child = Bun.spawn(["/bin/sh", "-c", fileScript(writeBody(path, 3))("end")], {
    env: { ...process.env, PATH: `${folder}/secret/bin:${process.env.PATH}` },
    stdin: Buffer.from("new"),
    stdout: "ignore",
    stderr: "ignore",
  });
  await child.exited;
  expect(await readFile(path, "utf8")).toBe("new");
  expect(await readFile(join(folder, "seen"), "utf8")).toStartWith("drwx------");
});

test("a new file gets the normal mode", async () => {
  await (await alpha()).writeFile("plain", "x", context);
  await writeFile(join(folder, "local"), "x");
  expect((await stat(join(folder, "plain"))).mode).toBe((await stat(join(folder, "local"))).mode);
});

test("a write refuses what is not a regular file", async () => {
  Bun.spawnSync(["mkfifo", join(folder, "fifo")]);
  await symlink("fifo", join(folder, "to-fifo"));
  const env = await alpha();
  for (const path of ["fifo", "to-fifo", "/dev/null"]) {
    const written = await env.writeFile(path, "x", context);
    expect(!written.ok && written.error.message).toStartWith("Not a regular file");
  }
  expect((await lstat(join(folder, "fifo"))).isFIFO()).toBe(true);
});

test("a link and its target have one path", async () => {
  await writeFile(join(folder, "target"), "x");
  await mkdir(join(folder, "deep"));
  await symlink("../target", join(folder, "deep/link"));
  await symlink("deep", join(folder, "alias"));
  const env = await alpha();
  const paths = ["target", "deep/link", "alias/link", "alias"];
  const resolved = await Promise.all(paths.map((path) => env.canonicalPath(path, context)));
  expect(resolved.map((one) => one.ok && one.value)).toEqual(
    ["target", "target", "target", "deep"].map((path) => join(folder, path)),
  );
  const missing = await env.canonicalPath("alias/none", context);
  expect(!missing.ok && missing.error.code).toBe("not_found");
});

test("a reader keeps one copy of the file, so a change while it is read cannot mix two versions", async () => {
  await writeFile(join(folder, "changing"), "one\n");
  const env = await alpha();
  const opened = await env.openBinaryReader("changing", undefined, context);
  if (!opened.ok) throw opened.error;
  const first = await opened.value.info(context);
  await writeFile(join(folder, "changing"), "two, and longer\n");
  expect(await opened.value.info(context)).toEqual(first);
  const read = await opened.value.read(0, 100, context);
  expect(read.ok && Buffer.from(read.value).toString()).toBe("one\n");
});

test("a command that ends its own session leaves the other commands alone", async () => {
  const env = await alpha();
  let output = "";
  const long = env.exec(
    "echo > started; while [ ! -e go ]; do sleep 0.05; done; echo alive",
    { onOutput: (text) => (output += text) },
    context,
  );
  await appeared("started");
  const broken = await env.exec("kill -KILL $PPID", {}, context);
  expect(!broken.ok && broken.error.message).toContain("Lost the connection to alpha");
  await writeFile(join(folder, "go"), "");
  expect(await long).toEqual({ ok: true, value: { exitCode: 0 } });
  expect(output).toBe("alive\n");
});

const freeze = (file: string) => `p=$(ps -o ppid= -p $PPID); echo $p > ${file}; kill -STOP $p; sleep 60`;

test("a timeout on a silent link says that the command may still run", async () => {
  const env = await alpha();
  const running = env.exec(freeze("frozen-timeout"), { timeout: 1 }, context);
  const pid = Number(await appeared("frozen-timeout"));
  try {
    const result = await running;
    expect(!result.ok && result.error.message).toBe(
      "Command timed out after 1 seconds. alpha did not confirm the stop: the command may still run there.",
    );
  } finally {
    process.kill(pid, "SIGCONT");
  }
});

test("a stop on a silent link tells the user that the command may still run", async () => {
  const env = await alpha();
  const stopper = new AbortController();
  const running = env.exec(freeze("frozen-stop"), {}, withAbortSignal(stopper.signal, context));
  const pid = Number(await appeared("frozen-stop"));
  try {
    stopper.abort();
    const result = await running;
    expect(!result.ok && result.error.code).toBe("aborted");
    expect(warned).toEqual(["alpha did not confirm the stop: the command may still run there."]);
  } finally {
    process.kill(pid, "SIGCONT");
  }
  expect((await env.exec("true", {}, context)).ok).toBe(true);
});

test("a call that is aborted before it starts opens no connection", async () => {
  let opened = 0;
  const silent = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {}, open: () => void opened++ } });
  const own = machinesFrom([{ host: `ssh://127.0.0.1:${silent.port}`, name: "silent" }]);
  const stopper = new AbortController();
  stopper.abort();
  await expect(own.env("silent", withAbortSignal(stopper.signal, context))).rejects.toThrow();
  await (await alpha()).exec("sleep 0.5", {}, context);
  expect(opened).toBe(0);
  own.close();
  silent.stop(true);
});

test("a command that leaves processes on the machine says so", async () => {
  const env = await machines.env("alpha", context, { endsLeftovers: true });
  const left = await env.exec("sleep 60 & echo $! > stray", {}, context);
  expect(left).toEqual({ ok: true, value: { exitCode: 0, leftProcesses: true } });
  const pid = Number(await appeared("stray"));
  const deadline = Date.now() + 5000;
  const isAlive = () => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };
  while (isAlive() && Date.now() < deadline) await Bun.sleep(20);
  expect(isAlive()).toBe(false);
  expect(await env.exec("echo $(echo done) | cat", {}, context)).toEqual({
    ok: true,
    value: { exitCode: 0, leftProcesses: false },
  });
  expect(await readdir(folder)).toContain("stray");
});
