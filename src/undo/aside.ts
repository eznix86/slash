import {
  constants,
  copyFileSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { hasCode } from "~/support/files.ts";

export const TEMPORARY_PREFIX = ".slash-undo-";
const SWAP = ".swap";

export type Aside = { to: string; moving: string };

type Move = { beside: string; to: string };

type Swap = { target: string; temporary: string; taken: string };

export function noteSwap({ to, moving }: Aside, { target, temporary }: Omit<Swap, "taken">): Disposable {
  const note = join(moving, `${crypto.randomUUID()}${SWAP}`);
  mkdirSync(moving, { recursive: true, mode: 0o700 });
  writeFileSync(note, JSON.stringify({ target, temporary, taken: to } satisfies Swap), { mode: 0o600 });
  return { [Symbol.dispose]: () => rmSync(note, { force: true }) };
}

function finishSwap(note: string) {
  const swap = noteIn<Swap>(note);
  if (swap) {
    const { target, temporary, taken } = swap;
    if (!exists(dirname(target))) return;
    if (!exists(target) && exists(temporary) && exists(taken)) copiedUnchanged(taken, target);
    rmSync(temporary, { force: true });
  }
  rmSync(note);
}

const exists = (path: string) => lstatSync(path, { throwIfNoEntry: false }) !== undefined;

export function place(from: string, to: string) {
  if (lstatSync(from).isSymbolicLink()) symlinkSync(readlinkSync(from, { encoding: "buffer" }), to);
  else {
    try {
      linkSync(from, to);
    } catch (error) {
      if (hasCode(error, "EEXIST")) throw error;
      copyFileSync(from, to, constants.COPYFILE_EXCL);
    }
  }
  unlinkSync(from);
}

export function takeAside(from: string, aside: Aside, isExpected: (at: string) => boolean) {
  if (exists(aside.to)) throw new Error(`Something is kept there already: ${aside.to}`);
  try {
    renameSync(from, aside.to);
  } catch (error) {
    if (!hasCode(error, "EXDEV")) throw error;
    return takeToAnotherDisk(from, aside, isExpected);
  }
  if (isExpected(aside.to)) return true;
  place(aside.to, from);
  return false;
}

function takeToAnotherDisk(from: string, { to, moving }: Aside, isExpected: (at: string) => boolean) {
  const beside = join(dirname(from), `${TEMPORARY_PREFIX}aside-${crypto.randomUUID()}`);
  const note = join(moving, crypto.randomUUID());
  mkdirSync(moving, { recursive: true, mode: 0o700 });
  writeFileSync(note, JSON.stringify({ beside, to } satisfies Move), { mode: 0o600 });
  renameSync(from, beside);
  let isTaken = false;
  try {
    isTaken = isExpected(beside) && copiedUnchanged(beside, to);
  } finally {
    if (isTaken) unlinkSync(beside);
    else {
      rmSync(to, { force: true });
      place(beside, from);
    }
    rmSync(note);
  }
  return isTaken;
}

function copiedUnchanged(from: string, to: string) {
  const before = lstatSync(from, { bigint: true });
  if (before.isSymbolicLink()) symlinkSync(readlinkSync(from, { encoding: "buffer" }), to);
  else {
    const { atime, mtime } = lstatSync(from);
    copyFileSync(from, to, constants.COPYFILE_EXCL);
    utimesSync(to, atime, mtime);
  }
  const after = lstatSync(from, { bigint: true });
  return before.size === after.size && before.mtimeNs === after.mtimeNs && before.ctimeNs === after.ctimeNs;
}

export function finishMoves(moving: string) {
  if (!exists(moving)) return;
  const movesFirst = readdirSync(moving).toSorted(
    (one, other) => Number(one.endsWith(SWAP)) - Number(other.endsWith(SWAP)),
  );
  for (const name of movesFirst) {
    try {
      const finish = name.endsWith(SWAP) ? finishSwap : finishMove;
      finish(join(moving, name));
    } catch {
      continue;
    }
  }
}

function noteIn<Note>(note: string): Note | undefined {
  try {
    return JSON.parse(readFileSync(note, "utf8")) as Note;
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

function finishMove(note: string) {
  const move = noteIn<Move>(note);
  if (move) {
    const { beside, to } = move;
    if (!exists(dirname(beside))) return;
    if (exists(beside)) {
      mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
      rmSync(to, { force: true });
      if (!copiedUnchanged(beside, to)) return;
      unlinkSync(beside);
    }
  }
  rmSync(note);
}
