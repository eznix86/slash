import { userGit } from "~/jobs/user-git.ts";

export type Committed = { original: string; copy: string; head: string; wanted: string; branch?: string };

async function isThere(original: string, head: string) {
  const held = await userGit(original, ["for-each-ref", "--count=1", "--contains", head]);
  return held.code === 0 && held.output !== "";
}

async function freeBranch(original: string, wanted: string) {
  for (let count = 1; ; count++) {
    const branch = count === 1 ? wanted : `${wanted}-${count}`;
    const found = await userGit(original, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]);
    if (found.code !== 0) return branch;
  }
}

export async function keepCommits({ original, copy, head, wanted, branch }: Committed) {
  if (await isThere(original, head)) return branch;
  const into = async (name: string) =>
    userGit(original, ["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", copy, `${head}:refs/heads/${name}`]);
  if (branch !== undefined && (await into(branch)).code === 0) return branch;
  const fresh = await freeBranch(original, wanted);
  const fetched = await into(fresh);
  if (fetched.code !== 0) throw new Error(`The commits could not be brought over: ${fetched.complaint}`);
  return fresh;
}
