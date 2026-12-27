import { rmSync } from "node:fs";
import { chmod, lstat, mkdtemp, open, readdir, rename, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { underHome } from "~/config/home.ts";
import { hasCode } from "~/support/files.ts";
import { restoreOnExit } from "~/support/restore-on-exit.ts";
import { keepProgram, type RunningProgram } from "~/updates/programs.ts";
import { type Downloading, publishedSignature, publishedSum, saveDownload, type Sources } from "~/updates/releases.ts";
import { isSigned, type Released } from "~/updates/signature.ts";
import { isVersion } from "~/updates/version.ts";

const STAGING = ".slash-update-";
const ABANDONED_MS = 60 * 60 * 1000;
const UNPACKING_MS = 60_000;
const STARTING_MS = 30_000;
const UNWRITABLE = ["EACCES", "EPERM", "EROFS"];

export type Program = RunningProgram & { archive: string; version: string };

export type Installation = {
  program: Program;
  directory: string;
  sources: Sources;
  version: string;
  replaced: string;
  signal: AbortSignal;
  downloading: Downloading;
};

type Run = { cwd: string; signal: AbortSignal; milliseconds: number };

async function printedBy(command: string[], { cwd, signal, milliseconds }: Run) {
  signal.throwIfAborted();
  const child = Bun.spawn(command, {
    cwd,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
    signal: AbortSignal.any([signal, AbortSignal.timeout(milliseconds)]),
    killSignal: "SIGKILL",
  });
  const [output, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
  signal.throwIfAborted();
  return code === 0 ? output.trim() : undefined;
}

export async function versionOf(path: string, signal: AbortSignal) {
  const how = { cwd: dirname(path), signal, milliseconds: STARTING_MS };
  const printed = await printedBy([path, "--version"], how).catch(() => undefined);
  signal.throwIfAborted();
  return isVersion(printed) ? printed : undefined;
}

export async function removeAbandoned(folder: string) {
  for (const name of await readdir(folder).catch(() => [])) {
    if (!name.startsWith(STAGING)) continue;
    const path = join(folder, name);
    const found = await stat(path).catch(() => undefined);
    if (found && Date.now() - found.mtimeMs > ABANDONED_MS) await rm(path, { recursive: true, force: true });
  }
}

async function stagingBeside(path: string) {
  const folder = dirname(path);
  let staging: string;
  try {
    staging = await mkdtemp(join(folder, STAGING));
  } catch (error) {
    if (!UNWRITABLE.some((code) => hasCode(error, code))) throw error;
    throw new Error(`slash cannot write in ${underHome(folder)}, so it did not update.`, { cause: error });
  }
  const removal = restoreOnExit(() => rmSync(staging, { recursive: true, force: true }));
  await removeAbandoned(folder);
  return { folder: staging, [Symbol.dispose]: () => removal[Symbol.dispose]() };
}

async function flush(path: string) {
  await using opened = await open(path, "r");
  await opened.sync();
}

type Signed = { url: string; publicKey: string; signal: AbortSignal };

async function requireSignature(released: Released, { url, publicKey, signal }: Signed) {
  const signature = await publishedSignature(url, signal);
  if (signature === undefined) throw new Error("The release is not signed, so nothing was installed.");
  if (!isSigned(released, signature, publicKey)) {
    throw new Error("The signature of the download is not right, so nothing was installed.");
  }
}

export async function install(installation: Installation) {
  const { program, directory, sources, version, replaced, signal, downloading } = installation;
  using staging = await stagingBeside(program.path);
  const name = `${program.archive}.tar.gz`;
  const url = `${sources.download}/v${version}/${name}`;
  const archive = join(staging.folder, name);
  const expected = await publishedSum(`${url}.sha256`, signal);
  const actual = await saveDownload(url, archive, signal, downloading);
  if (actual !== expected) throw new Error("The download is damaged, so nothing was installed.");
  const signed = { url: `${url}.sig`, publicKey: sources.publicKey, signal };
  await requireSignature({ version, archive: name, sum: actual }, signed);

  const unpacking = { cwd: staging.folder, signal, milliseconds: UNPACKING_MS };
  const unpacked = await printedBy(["tar", "-xzof", archive, "-C", staging.folder, "slash"], unpacking);
  const staged = join(staging.folder, "slash");
  const isProgram = unpacked !== undefined && (await lstat(staged)).isFile();
  if (!isProgram) throw new Error("The download holds no program, so nothing was installed.");
  await chmod(staged, 0o755);
  const printed = await versionOf(staged, signal);
  if (printed === undefined) throw new Error("The downloaded program does not start, so nothing was installed.");
  if (printed !== version) {
    throw new Error(`The download is version ${printed}, not ${version}, so nothing was installed.`);
  }
  await keepProgram(directory, program.path, replaced);
  await flush(staged);
  signal.throwIfAborted();
  await rename(staged, program.path);
  await flush(dirname(program.path)).catch(() => {});
}
