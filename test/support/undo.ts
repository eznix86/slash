import { afterEach, beforeEach } from "bun:test";
import { chmod, lstat, mkdir, readFile, readlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { undoStore } from "~/undo/history.ts";
import type { Limits } from "~/undo/snapshot.ts";
import { createRecorder } from "~/undo/recorder.ts";
import { applyUndo, type Direction, listUndo } from "~/undo/restore.ts";
import { createProject } from "~test/support/project.ts";

export let project: Awaited<ReturnType<typeof createProject>>;
export function freshProjectForEachTest() {
  beforeEach(async () => {
    project = await createProject();
  });
  afterEach(() => project.remove());
}

export const at = (path: string) => join(project.folder, path);
export const store = () => undoStore(join(project.home, "project"));
export const read = (path: string) => readFile(at(path), "utf8");
export const exists = (path: string) =>
  lstat(at(path)).then(
    () => true,
    () => false,
  );
export const linked = (path: string) => readlink(at(path));

export async function put(path: string, content: string | Uint8Array, mode?: number) {
  await mkdir(dirname(at(path)), { recursive: true });
  await writeFile(at(path), content);
  if (mode !== undefined) await chmod(at(path), mode);
}

export function sh(command: string) {
  const done = Bun.spawnSync(["sh", "-c", command], { cwd: project.folder, env: project.env("report") });
  if (done.exitCode !== 0) throw new Error(done.stderr.toString());
  return done.stdout.toString();
}

export function recorder({ limits, session = "one" }: { limits?: Limits; session?: string } = {}) {
  const warnings: string[] = [];
  const options = { store: store(), folder: project.folder, session, isGlobal: false, limits };
  return { ...createRecorder({ ...options, warn: (message) => void warnings.push(message) }), warnings };
}

export async function run(change: () => unknown, options?: Parameters<typeof recorder>[0]) {
  const one = recorder(options);
  await one.begin("change things");
  await one.beforeChange("change things");
  await change();
  await one.end();
  return one;
}

export const listing = () => listUndo(store(), project.folder);

export async function findings(direction: Direction = "undo") {
  const offer = (await listing()).offers[direction];
  return offer?.findings.map(({ change, kind }) => `${change.path} ${kind}`).toSorted();
}

export async function undo({ includesChanged = false, direction = "undo" as Direction } = {}) {
  const offer = (await listing()).offers[direction];
  if (!offer) throw new Error(`Nothing to ${direction}`);
  return applyUndo(store(), offer, { includesChanged });
}
