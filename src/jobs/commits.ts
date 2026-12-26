import { existsSync } from "node:fs";
import { join } from "node:path";
import { userGit } from "~/jobs/user-git.ts";

export type Tip = { kind: "commit" | "tag"; name: string; commit: string };

const lines = (output: string) => output.split("\n").filter(Boolean);

async function refsOf(folder: string, under: string) {
  const listed = await userGit(folder, ["for-each-ref", "--format=%(objectname) %(refname)", under]);
  return lines(listed.output).map((line) => {
    const space = line.indexOf(" ");
    return { commit: line.slice(0, space), name: line.slice(space + 1) };
  });
}

export async function tipsOf(folder: string): Promise<Tip[]> {
  if (!existsSync(join(folder, ".git"))) return [];
  const branches = await refsOf(folder, "refs/heads");
  const tags = await refsOf(folder, "refs/tags");
  const stashes = await userGit(folder, ["stash", "list", "--format=%H"]);
  const head = await userGit(folder, ["rev-parse", "--verify", "--quiet", "HEAD"]);
  return [
    ...branches.map((ref) => ({ kind: "commit" as const, ...ref })),
    ...lines(stashes.output).map((commit) => ({ kind: "commit" as const, commit, name: `stash ${commit}` })),
    ...(head.code === 0 ? [{ kind: "commit" as const, commit: head.output, name: "HEAD" }] : []),
    ...tags.map((ref) => ({ kind: "tag" as const, ...ref })),
  ];
}

export const keyOf = ({ kind, name, commit }: Tip) => (kind === "tag" ? `${name} ${commit}` : commit);

export type Bringing = { original: string; copy: string; wanted: string; tip: Tip; earlier?: string };

async function isThere(original: string, commit: string) {
  const held = await userGit(original, ["for-each-ref", "--count=1", "--contains", commit]);
  return held.code === 0 && held.output !== "";
}

const FETCH = ["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", "--no-recurse-submodules"];

async function fetch({ original, copy, tip }: Bringing, ref: string) {
  return userGit(original, [...FETCH, copy, `${tip.commit}:${ref}`]);
}

async function fetchFresh(bringing: Bringing) {
  const { original, wanted } = bringing;
  let complaint = "";
  for (const stem of [wanted, wanted.replaceAll("/", "-")]) {
    for (let count = 1; count <= 100; count++) {
      const branch = count === 1 ? stem : `${stem}-${count}`;
      const taken = await userGit(original, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]);
      if (taken.code === 0) continue;
      const fetched = await fetch(bringing, `refs/heads/${branch}`);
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
  if (earlier !== undefined && (await fetch(bringing, `refs/heads/${earlier}`)).code === 0) return earlier;
  return fetchFresh(bringing);
}

export async function keepTag(bringing: Bringing) {
  const { original, tip } = bringing;
  const short = tip.name.slice("refs/tags/".length);
  const mine = await userGit(original, ["rev-parse", "--verify", "--quiet", tip.name]);
  if (mine.code === 0 && mine.output === tip.commit) return undefined;
  if (mine.code === 0) throw new Error(`The tag ${short} of the job was not brought over: you have one of that name`);
  const fetched = await fetch(bringing, tip.name);
  if (fetched.code !== 0) throw new Error(`The tag ${short} could not be brought over: ${fetched.complaint}`);
  return short;
}
