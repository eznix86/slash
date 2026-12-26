import { ABSENT, type Current, type FileState } from "~/undo/file-state.ts";
import type { Repository } from "~/undo/repository.ts";
import type { Doubt } from "~/undo/watch.ts";

export type Lines = { added: number; removed: number };

export type Step = { path: string; before: Current; after: Current; lines?: Lines; doubt?: Doubt };

export type Change = Step & { before: FileState; after: FileState };

const KINDS = { "100644": "file", "100755": "executable", "120000": "symlink" } as const;
const MODES = { file: "100644", executable: "100755", symlink: "120000" } as const;

function stateOf(mode: string, blob: string): FileState {
  const kind = KINDS[mode as keyof typeof KINDS];
  return kind ? { kind, blob } : ABSENT;
}

export async function changesBetween(repository: Repository, before: string, after: string, prefix: string) {
  const fields = (await repository.text(["diff-tree", "-r", "-z", "--no-renames", before, after])).split("\0");
  const counts = await lineCounts(repository, before, after);
  const changes: Change[] = [];
  for (let at = 0; at + 1 < fields.length; at += 2) {
    const [oldMode = "", newMode = "", oldBlob = "", newBlob = ""] = fields[at]!.slice(1).split(" ");
    const path = fields[at + 1]!;
    if (!path.startsWith(prefix)) continue;
    const lines = counts.get(path);
    changes.push({
      path: path.slice(prefix.length),
      before: stateOf(oldMode, oldBlob),
      after: stateOf(newMode, newBlob),
      ...(lines && { lines }),
    });
  }
  return changes;
}

async function lineCounts(repository: Repository, before: string, after: string) {
  const output = await repository.text(["diff-tree", "-r", "-z", "--no-renames", "--numstat", before, after]);
  const counts = new Map<string, Lines>();
  for (const line of output.split("\0")) {
    const [, added, removed, path] = /^(\d+)\t(\d+)\t([\s\S]+)$/.exec(line) ?? [];
    if (path !== undefined) counts.set(path, { added: Number(added), removed: Number(removed) });
  }
  return counts;
}

export async function withLineCounts(repository: Repository, changes: Change[]) {
  const treeOf = async (side: "before" | "after") => {
    const entries = changes.flatMap((change, at) => {
      const state = change[side];
      return state.kind === "absent" ? [] : [`${MODES[state.kind]} blob ${state.blob}\t${at}\n`];
    });
    return (await repository.text(["mktree"], { input: entries.join("") })).trim();
  };
  const counts = await lineCounts(repository, await treeOf("before"), await treeOf("after"));
  return changes.map((change, at) => {
    const lines = counts.get(String(at));
    return lines ? { ...change, lines } : change;
  });
}

export function blobsIn(changes: readonly Change[]) {
  return changes.flatMap(({ before, after }) =>
    [before, after].flatMap((state) => (state.kind === "absent" ? [] : [state.blob])),
  );
}
