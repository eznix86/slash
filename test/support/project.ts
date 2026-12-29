import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { folderName } from "~/sessions/folder.ts";
import { isSessionId } from "~/sessions/session-ids.ts";

const fauxCli = join(import.meta.dir, "faux-cli.ts");

export async function createProject({
  connected = ["alpha"],
  command = [process.execPath, fauxCli],
  parent = tmpdir(),
  judge = "automatic" as string | null,
} = {}) {
  const root = await realpath(await mkdtemp(join(parent, "pi-durable-")));
  const home = join(root, "home");
  const folder = join(root, "project");
  await mkdir(folder);
  await mkdir(home);
  const credentials = Object.fromEntries(connected.map((id) => [id, { type: "api_key", key: "stored-key" }]));
  const settingsFile = join(home, "settings.json");
  const save = (stored: object) =>
    writeFile(settingsFile, JSON.stringify({ judgeModel: judge ?? undefined, sandbox: "off", ...stored }));
  await save({});
  await writeFile(join(home, "auth.json"), JSON.stringify(credentials), { mode: 0o600 });

  function env(script: string) {
    return { ...process.env, SLASH_HOME: home, FAUX_SCRIPT: script, FORCE_COLOR: undefined };
  }

  function start(script: string, args: string[], cwd = folder) {
    return Bun.spawn([...command, ...args], {
      cwd,
      env: env(script),
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
  }

  return {
    root,
    home,
    folder,
    env,
    start,
    command,
    save,
    async saved() {
      const { judgeModel, sandbox, ...stored } = await readFile(settingsFile, "utf8").then(JSON.parse, () => ({}));
      const own = sandbox === "off" ? stored : { ...stored, sandbox };
      return judgeModel === judge ? own : { ...own, judgeModel };
    },
    async run(script: string, args: string[], cwd = folder) {
      return finished(start(script, args, cwd));
    },
    async read(file: string) {
      return JSON.parse(await readFile(join(home, file), "utf8"));
    },
    async sessions(cwd = folder) {
      const directory = join(home, folderName(cwd));
      const entries = await readdir(directory, { withFileTypes: true });
      return entries.filter((entry) => entry.isDirectory() && isSessionId(entry.name)).map((entry) => entry.name);
    },
    async remove() {
      await endHosts(home);
      await rm(root, { recursive: true, force: true });
    },
  };
}

async function endHosts(home: string) {
  const pids = await readFile(join(home, "host-pids"), "utf8").catch(() => "");
  for (const pid of pids.split("\n").filter(Boolean).map(Number)) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      continue;
    }
  }
}

export async function modelCalled({ folder }: { folder: string }) {
  while (!(await Bun.file(join(folder, "called")).exists())) await Bun.sleep(10);
}

export async function finished(child: Bun.ReadableSubprocess) {
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { stdout, stderr, exitCode };
}

export async function readUntil(stream: ReadableStream<Uint8Array>, expected: string) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let text = "";
  while (!text.includes(expected)) {
    const { value, done } = await reader.read();
    if (done) throw new Error(`Stream ended before "${expected}": ${text}`);
    text += decoder.decode(value, { stream: true });
  }
  reader.releaseLock();
  return text;
}
