import { existsSync } from "node:fs";
import { join } from "node:path";
import { userGit } from "~/jobs/user-git.ts";

export type Tip = { name: string; commit: string };

const lines = (output: string) => output.split("\n").filter(Boolean);

export async function tipsOf(folder: string): Promise<Tip[]> {
  if (!existsSync(join(folder, ".git"))) return [];
  const branches = await userGit(folder, ["for-each-ref", "--format=%(objectname) %(refname)", "refs/heads"]);
  const stashes = await userGit(folder, ["stash", "list", "--format=%H"]);
  const head = await userGit(folder, ["rev-parse", "--verify", "--quiet", "HEAD"]);
  return [
    ...lines(branches.output).map((line) => ({ commit: line.slice(0, 40), name: line.slice(41) })),
    ...lines(stashes.output).map((commit) => ({ commit, name: `stash ${commit}` })),
    ...(head.code === 0 ? [{ commit: head.output, name: "HEAD" }] : []),
  ];
}

export type Bringing = { original: string; copy: string; wanted: string; tip: Tip; earlier?: string };

async function isThere(original: string, commit: string) {
  const held = await userGit(original, ["for-each-ref", "--count=1", "--contains", commit]);
  return held.code === 0 && held.output !== "";
}

async function fetch({ original, copy, tip }: Bringing, branch: string) {
  const what = `${tip.commit}:refs/heads/${branch}`;
  return userGit(original, ["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", copy, what]);
}

async function fetchFresh(bringing: Bringing) {
  const { original, wanted } = bringing;
  let complaint = "";
  for (const stem of [wanted, wanted.replaceAll("/", "-")]) {
    for (let count = 1; count <= 100; count++) {
      const branch = count === 1 ? stem : `${stem}-${count}`;
      const taken = await userGit(original, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]);
      if (taken.code === 0) continue;
      const fetched = await fetch(bringing, branch);
      if (fetched.code === 0) return branch;
      complaint = fetched.complaint;
      break;
    }
  }
  throw new Error(`The commits could not be brought over: ${complaint}`);
}

export async function keepCommit(bringing: Bringing) {
  const { original, tip, earlier } = bringing;
  if (await isThere(original, tip.commit)) return undefined;
  if (earlier !== undefined && (await fetch(bringing, earlier)).code === 0) return earlier;
  return fetchFresh(bringing);
}
