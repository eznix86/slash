import { existsSync } from "node:fs";
import { join } from "node:path";
import { userGit } from "~/jobs/user-git.ts";
import type { Repository } from "~/undo/repository.ts";
import { type Limits, type Snapshot, takeSnapshot } from "~/undo/snapshot.ts";

const LIMITS: Limits = { files: 200_000, milliseconds: 120_000 };

export type CopyState = Snapshot & { nested: Record<string, string> };

export type Snapshooting = { repository: Repository; store: string; copy: string };

export async function headOf(folder: string) {
  if (!existsSync(join(folder, ".git"))) return undefined;
  const head = await userGit(folder, ["rev-parse", "--verify", "--quiet", "HEAD"]);
  return head.code === 0 ? head.output : undefined;
}

async function trackedThoughIgnored(copy: string) {
  if (!existsSync(join(copy, ".git"))) return [];
  const listed = await userGit(copy, ["ls-files", "-z", "--cached", "--ignored", "--exclude-standard"]);
  if (listed.code !== 0) throw new Error(`git ls-files failed: ${listed.complaint}`);
  return listed.output.split("\0").filter(Boolean);
}

async function signatureOfNested(folder: string) {
  const asked = [
    ["rev-parse", "HEAD"],
    ["status", "--porcelain", "-z"],
    ["diff", "HEAD"],
  ];
  const answers = await Promise.all(asked.map((args) => userGit(folder, args)));
  return String(Bun.hash(answers.map((answer) => answer.output).join("\0")));
}

export async function copyState({ repository, store, copy }: Snapshooting): Promise<CopyState> {
  const taken = await takeSnapshot(repository, {
    folder: copy,
    hidden: store,
    limits: LIMITS,
    startedAt: { workTree: copy, prefix: "" },
    tracked: await trackedThoughIgnored(copy),
  });
  if (taken.kind !== "taken") throw new Error("the folder is too big to be read");
  const nested: CopyState["nested"] = {};
  for (const path of taken.snapshot.covered) nested[path] = await signatureOfNested(join(copy, path));
  return { ...taken.snapshot, nested };
}
