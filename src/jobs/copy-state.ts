import { existsSync, lstatSync, readlinkSync } from "node:fs";
import { join } from "node:path";
import { ignoredFiles, type Signatures, signaturesUnder } from "~/jobs/ignored-files.ts";
import { userGit } from "~/jobs/user-git.ts";
import { listed, type Repository } from "~/undo/repository.ts";
import { type Limits, type Snapshot, takeSnapshot } from "~/undo/snapshot.ts";

const LIMITS: Limits = { files: 200_000, milliseconds: 120_000 };

export type CopyState = Snapshot & { nested: Signatures; ignored: Signatures };

export type Snapshooting = { repository: Repository; store: string; copy: string };

async function trackedThoughIgnored(copy: string) {
  if (!existsSync(join(copy, ".git"))) return [];
  const found = await userGit(copy, ["ls-files", "-z", "--cached", "--ignored", "--exclude-standard"]);
  if (found.code !== 0) throw new Error(`git ls-files failed: ${found.complaint}`);
  return listed(found.output);
}

async function contentSignatures(folder: string, paths: string[]) {
  const signatures: string[] = [];
  for (const path of paths) {
    const full = join(folder, path);
    const stats = lstatSync(full, { throwIfNoEntry: false });
    if (stats?.isDirectory()) signatures.push(`${path} ${await signatureOfNested(full)}`);
    else if (stats?.isSymbolicLink()) signatures.push(`${path} ${readlinkSync(full)}`);
    else if (stats) signatures.push(`${path} ${Bun.hash(await Bun.file(full).bytes())}`);
  }
  return signatures;
}

async function submoduleSignatures(folder: string) {
  const staged = await userGit(folder, ["ls-files", "-z", "--stage"]);
  const links = listed(staged.output).filter((line) => line.startsWith("160000 "));
  const paths = links.map((line) => line.slice(line.indexOf("\t") + 1));
  return contentSignatures(
    folder,
    paths.filter((path) => existsSync(join(folder, path, ".git"))),
  );
}

async function signatureOfNested(folder: string): Promise<string> {
  const head = await userGit(folder, ["rev-parse", "--verify", "--quiet", "HEAD"]);
  const which = head.code === 0 ? ["--others"] : ["--cached", "--others"];
  const asked = [
    ["status", "--porcelain", "-z", "--ignore-submodules=dirty"],
    ["diff", "--ignore-submodules=dirty", "--submodule=short", "HEAD"],
    ["stash", "list"],
    ["for-each-ref"],
  ];
  const answers = await Promise.all(asked.map((args) => userGit(folder, args)));
  const untracked = await userGit(folder, ["ls-files", "-z", ...which, "--exclude-standard"]);
  const ignored = await userGit(folder, [
    "ls-files",
    "-z",
    "--others",
    "--ignored",
    "--exclude-standard",
    "--directory",
  ]);
  const signed = [
    head.output,
    ...(await submoduleSignatures(folder)),
    ...answers.map((answer) => answer.output),
    ...(await contentSignatures(folder, listed(untracked.output))),
    JSON.stringify(await signaturesUnder(folder, listed(ignored.output))),
  ];
  return String(Bun.hash(signed.join("\0")));
}

export async function copyState({ repository, store, copy }: Snapshooting): Promise<CopyState> {
  const taken = await takeSnapshot(repository, {
    folder: copy,
    hidden: store,
    limits: LIMITS,
    startedAt: { workTree: copy, prefix: "" },
    tracked: await trackedThoughIgnored(copy),
    exactNames: true,
  });
  if (taken.kind !== "taken") throw new Error("the folder is too big to be read");
  const nested: CopyState["nested"] = {};
  for (const path of taken.snapshot.covered) nested[path] = await signatureOfNested(join(copy, path));
  return { ...taken.snapshot, nested, ignored: await ignoredFiles(repository, copy) };
}
