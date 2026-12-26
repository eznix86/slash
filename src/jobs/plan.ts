import { existsSync, lstatSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, sep } from "node:path";
import { copiesDirectory, copyDirectory, newCopyName } from "~/jobs/copies.ts";
import { userGit } from "~/jobs/user-git.ts";
import { isGitInstalled } from "~/undo/repository.ts";
import { coversWholeFolder } from "~/undo/snapshot.ts";

export type CopyPlan = { kind: "copy"; name: string; original: string; copy: string; work: string; inOriginal: string };

export type JobPlan = CopyPlan | { kind: "inPlace"; reason?: string };

export type PlanRequest = { folder: string; home: string; isGlobal: boolean };

export const isWithin = (path: string, folder: string) => path === folder || path.startsWith(`${folder}${sep}`);

function repositoryRootOf(folder: string) {
  const home = realpathSync(homedir());
  for (let root = folder; root !== home && dirname(root) !== root; root = dirname(root)) {
    if (existsSync(join(root, ".git"))) return root;
  }
  return folder;
}

export async function projectOf(folder: string) {
  const root = repositoryRootOf(folder);
  if (root === folder) return root;
  const ignored = await userGit(root, ["check-ignore", "--quiet", "--no-index", relative(root, folder)]);
  return ignored.code === 0 ? folder : root;
}

export async function planJob({ folder, home, isGlobal }: PlanRequest): Promise<JobPlan> {
  if (isGlobal || !coversWholeFolder(folder)) return { kind: "inPlace" };
  if (!isGitInstalled()) return { kind: "inPlace", reason: "git is not installed" };
  const original = await projectOf(folder);
  const git = lstatSync(join(original, ".git"), { throwIfNoEntry: false });
  if (git?.isSymbolicLink()) return { kind: "inPlace", reason: "its .git is a link" };
  if (git && !git.isDirectory()) {
    return { kind: "inPlace", reason: "this is a linked worktree or a submodule" };
  }
  if (isWithin(realpathSync(home), original)) return { kind: "inPlace", reason: "the folder holds the slash home" };
  const name = newCopyName();
  const copy = join(copyDirectory(realpathSync(home), name), basename(original));
  return { kind: "copy", name, original, copy, work: join(copy, relative(original, folder)), inOriginal: folder };
}

export const projectFolderOf = ({ copy, original }: CopyPlan, folder: string) =>
  isWithin(folder, copy) ? join(original, relative(copy, folder)) : folder;

export const isCopyFolder = (home: string, folder: string) =>
  existsSync(home) && isWithin(folder, copiesDirectory(realpathSync(home)));
