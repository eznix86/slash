import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { Home } from "~/config/home.ts";
import { copyDirectory, removeCopy, removeUnownedCopies } from "~/jobs/copies.ts";
import type { Delivery } from "~/jobs/delivery.ts";
import { hasCode } from "~/support/files.ts";
import { isHeld, tryLockRemovedOnRelease } from "~/support/lock.ts";
import { isTaskRecord, mayHoldChanges, type TaskDetails, type TaskEnd, type TaskRecord } from "~/tasks/record.ts";

const DIRECTORY = "_tasks";
const RECORD_NAME = /^([1-9]\d*)\.json$/;
const SOCKET_FILE = /^(.+\.sock)(\.lock)?$/;
const KEPT_ENDED = 50;
const LEFTOVER_AFTER_MS = 24 * 60 * 60 * 1000;

export const holdSocket = (path: string) => tryLockRemovedOnRelease(`${path}.lock`);

export function openTaskStore(home: Pick<Home, "directory">) {
  const directory = join(home.directory, DIRECTORY);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  chmodSync(directory, 0o700);
  const recordFile = (id: number) => join(directory, `${id}.json`);
  const lockFile = (id: number) => join(directory, `${id}.lock`);
  const seenFile = (id: number) => join(directory, `${id}.seen`);
  const socketPath = (name: string) => join(directory, name);
  const isAlive = (id: number) => isHeld(lockFile(id));

  function newestFirst() {
    return readdirSync(directory)
      .flatMap((name) => RECORD_NAME.exec(name)?.slice(1).map(Number) ?? [])
      .sort((one, other) => other - one);
  }

  function read(id: number) {
    try {
      const record: unknown = JSON.parse(readFileSync(recordFile(id), "utf8"));
      return isTaskRecord(record) && record.id === id ? record : undefined;
    } catch (error) {
      if (error instanceof SyntaxError || hasCode(error, "ENOENT")) return undefined;
      throw error;
    }
  }

  function write(record: TaskRecord) {
    const temporary = `${recordFile(record.id)}.${crypto.randomUUID()}.tmp`;
    writeFileSync(temporary, JSON.stringify(record), { mode: 0o600 });
    renameSync(temporary, recordFile(record.id));
  }

  function remove(id: number) {
    using lock = tryLockRemovedOnRelease(lockFile(id));
    if (!lock) return false;
    const { socket, copy } = read(id) ?? {};
    if (copy) removeCopy(home.directory, copy);
    if (socket) rmSync(socketPath(socket), { force: true });
    rmSync(recordFile(id), { force: true });
    rmSync(seenFile(id), { force: true });
    return true;
  }

  function markSeen(id: number) {
    try {
      writeFileSync(seenFile(id), "", { flag: "wx", mode: 0o600 });
      return true;
    } catch (error) {
      if (!hasCode(error, "EEXIST")) throw error;
      return false;
    }
  }

  const holdsChanges = (record: TaskRecord) =>
    mayHoldChanges(record) && existsSync(copyDirectory(home.directory, record.copy!));

  function prune() {
    let kept = 0;
    for (const id of newestFirst()) {
      const record = read(id);
      if (!record || isAlive(id) || holdsChanges(record)) continue;
      if (!existsSync(record.session) || ++kept > KEPT_ENDED) remove(id);
    }
    clearLeftovers();
    clearCopies();
  }

  function clearCopies() {
    const records = newestFirst().map(read);
    if (records.includes(undefined)) return;
    const owned = records.flatMap((record) => record?.copy ?? []);
    removeUnownedCopies(home.directory, new Set(owned));
  }

  function clearLeftovers() {
    const owned = new Set(newestFirst().map((id) => read(id)?.socket));
    for (const name of readdirSync(directory)) {
      const socket = SOCKET_FILE.exec(name)?.[1];
      if (!socket && !name.endsWith(".tmp")) continue;
      const changed = statSync(join(directory, name), { throwIfNoEntry: false })?.mtimeMs;
      if (changed === undefined || Date.now() - changed < LEFTOVER_AFTER_MS) continue;
      if (!socket) rmSync(join(directory, name), { force: true });
      else if (!owned.has(socket)) removeSocketUnlessHeld(socket);
    }
  }

  function removeSocketUnlessHeld(name: string) {
    using unheld = holdSocket(socketPath(name));
    if (unheld) rmSync(socketPath(name), { force: true });
  }

  return {
    read,
    remove,
    isAlive,
    markSeen,
    isSeen: (id: number) => existsSync(seenFile(id)),
    socketPath,
    newSocketPath: () => socketPath(`${crypto.randomUUID().slice(0, 13)}.sock`),
    list: () =>
      newestFirst()
        .flatMap((id) => read(id) ?? [])
        .filter((record) => existsSync(record.session) || holdsChanges(record)),
    create(details: TaskDetails) {
      for (let id = (newestFirst()[0] ?? 0) + 1; ;) {
        const lock = tryLockRemovedOnRelease(lockFile(id));
        if (!lock || existsSync(recordFile(id))) {
          lock?.[Symbol.dispose]();
          if (existsSync(recordFile(id))) id++;
          else Bun.sleepSync(1);
          continue;
        }
        let record: TaskRecord = { id, announces: true, ...details };
        write(record);
        const change = (changed: Partial<TaskRecord>) => write((record = { ...record, ...changed }));
        return {
          id,
          end: (end: TaskEnd) => change({ end }),
          deliver: (delivery: Delivery) => change({ delivery }),
          [Symbol.dispose]() {
            lock[Symbol.dispose]();
            prune();
          },
        };
      }
    },
  };
}

export type TaskStore = ReturnType<typeof openTaskStore>;
export type OwnedTask = ReturnType<TaskStore["create"]>;
