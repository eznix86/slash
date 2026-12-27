import { rename, writeFile } from "node:fs/promises";
import { shownPath } from "~/config/home.ts";
import { readStoredJson } from "~/config/stored-json.ts";
import { readIfPresent } from "~/support/files.ts";
import { isRecord, isText } from "~/support/guards.ts";
import { waitForLock } from "~/support/lock.ts";
import { parsedJson } from "~/support/parsed-json.ts";

export type Allowed = { key: string; covers: string };

const isAllowed = (value: unknown): value is Allowed => isRecord(value) && isText(value.key) && isText(value.covers);

const isList = (value: unknown): value is Allowed[] => Array.isArray(value) && value.every(isAllowed);

export function openAllowed(path: string, lockPath: string) {
  const stored = async () =>
    (await readStoredJson(path, { isValid: isList, remedy: "Delete it, or fix it by hand." })) ?? [];

  async function load(): Promise<{ entries: Allowed[]; damaged?: string }> {
    const text = await readIfPresent(path);
    if (text === undefined) return { entries: [] };
    const value = parsedJson(text);
    return isList(value) ? { entries: value } : { entries: [], damaged: shownPath(path) };
  }

  let saving = Promise.resolve();
  function save(change: (before: Allowed[]) => Allowed[]) {
    const write = async () => {
      using _lock = await waitForLock(lockPath);
      const temporary = `${path}.${process.pid}.tmp`;
      await writeFile(temporary, JSON.stringify(change(await stored()), null, 2), { mode: 0o600 });
      await rename(temporary, path);
    };
    const saved = saving.then(write);
    saving = saved.catch(() => {});
    return saved;
  }

  return {
    load,
    list: async () => (await load()).entries,
    add: (added: Allowed[]) =>
      save((before) => [...before.filter((one) => !added.some(({ key }) => key === one.key)), ...added]),
    remove: (key: string) => save((before) => before.filter((one) => one.key !== key)),
  };
}

export type AllowedList = ReturnType<typeof openAllowed>;
