import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type Current, type FileState, isSameState, isStorable, type Present } from "~/undo/file-state.ts";
import type { Repository } from "~/undo/repository.ts";

export const OURS = "your version";
export const THEIRS = "the job's version";

export const hasMarkers = (content: Uint8Array) => {
  const text = new TextDecoder().decode(content);
  return text.includes(`<<<<<<< ${OURS}`) || text.includes(`>>>>>>> ${THEIRS}`);
};

export type Sides = { base: FileState; current: Current; theirs: FileState };

export type Verdict =
  | { kind: "same" }
  | { kind: "write"; state: FileState; content?: Uint8Array }
  | { kind: "conflict"; merged?: Uint8Array };

const modeOf = (state: Current) => ("mode" in state ? state.mode : undefined);

const isSame = (one: Current, other: Current) =>
  isSameState(one, other) &&
  (modeOf(one) === undefined || modeOf(other) === undefined || modeOf(one) === modeOf(other));

type Regular = Present & { kind: "file" | "executable" };

const isRegular = (state: Current): state is Regular => state.kind === "file" || state.kind === "executable";

const isBinary = (content: Uint8Array) => content.subarray(0, 8000).includes(0);

export type Merging = {
  repository: Repository;
  scratch: string;
  contentOf: (blob: string) => Promise<Uint8Array>;
};

export async function judgeThreeWay(merging: Merging, { base, current, theirs }: Sides): Promise<Verdict> {
  if (isStorable(current) && isSame(current, theirs)) return { kind: "same" };
  if (isStorable(current) && isSame(current, base)) return { kind: "write", state: withKeptMode() };
  if (!isRegular(current) || !isRegular(theirs) || (base.kind !== "absent" && !isRegular(base))) {
    return { kind: "conflict" };
  }
  return merged(merging, base.kind === "absent" ? undefined : base, current, theirs);

  function withKeptMode(): FileState {
    if (!isRegular(theirs) || !isRegular(current) || !isRegular(base)) return theirs;
    return theirs.mode === base.mode ? { ...theirs, mode: current.mode } : theirs;
  }
}

async function merged(
  { repository, scratch, contentOf }: Merging,
  base: Regular | undefined,
  current: Regular,
  theirs: Regular,
): Promise<Verdict> {
  const started = base ? await contentOf(base.blob) : new Uint8Array();
  const ours = await contentOf(current.blob);
  const job = await contentOf(theirs.blob);
  const mode = base && theirs.mode === base.mode ? current.mode : theirs.mode;
  const kind = (mode ?? 0) & 0o100 ? "executable" : "file";
  const writing = (content: Uint8Array, blob: string): Verdict => ({
    kind: "write",
    state: { kind, blob, mode },
    content,
  });
  if (base?.blob === current.blob) return writing(job, theirs.blob);
  if (base?.blob === theirs.blob || current.blob === theirs.blob) return writing(ours, current.blob);
  if ([started, ours, job].some(isBinary)) return { kind: "conflict" };
  const files = [ours, started, job].map((_, at) => join(scratch, `merge-${at}`));
  await Promise.all([ours, started, job].map((content, at) => writeFile(files[at]!, content, { mode: 0o600 })));
  const labels = [OURS, "before the job", THEIRS].flatMap((label) => ["-L", label]);
  const { code, output, complaint } = await repository.run(["merge-file", "-p", ...labels, ...files]);
  if (code > 127) throw new Error(`git merge-file failed: ${complaint.trim()}`);
  if (code > 0) return { kind: "conflict", merged: output };
  return writing(output, await repository.save(output));
}
