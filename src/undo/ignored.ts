import { existsSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { type Repository, userExcludes } from "~/undo/repository.ts";
import { workTreeOf, writeExclusions } from "~/undo/snapshot.ts";

function nestedRepositoryOf(folder: string, path: string) {
  for (let parent = dirname(path); parent !== "."; parent = dirname(parent)) {
    if (existsSync(join(folder, parent, ".git"))) return parent;
  }
  return undefined;
}

export async function isIgnored(repository: Repository, folder: string, path: string) {
  if (path.split("/").includes(".git")) return true;
  const nested = nestedRepositoryOf(folder, path);
  const { workTree, prefix } =
    nested === undefined ? await workTreeOf(repository, folder) : { workTree: join(folder, nested), prefix: "" };
  const inTree = nested === undefined ? `${prefix}${path}` : relative(nested, path);
  await writeExclusions(repository, workTree);
  const { code, complaint } = await repository.run(["check-ignore", "--no-index", "-z", "--stdin"], {
    workTree,
    excludes: await userExcludes(workTree),
    input: `${inTree}\0`,
  });
  if (code > 1) throw new Error(`git check-ignore failed: ${complaint.trim().split("\n")[0]}`);
  return code === 0;
}
