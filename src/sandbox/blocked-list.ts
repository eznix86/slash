import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { redactText } from "~/agent/questions/redact.ts";
import { shownPath } from "~/config/home.ts";
import type { Fingerprint } from "~/inspect/types.ts";
import { readIfPresent, replaceFile } from "~/support/files.ts";
import { isRecord, isText } from "~/support/guards.ts";
import { waitForLock } from "~/support/lock.ts";
import { parsedJson } from "~/support/parsed-json.ts";

const KINDS = ["connect", "write", "read", "inspect"] as const;
const MOST_ENTRIES = 100;
const LONGEST_COMMAND = 500;

export type BlockedKind = (typeof KINDS)[number];

export type Block = {
  kind: BlockedKind;
  place: string;
  command: string;
  task?: number;
  isFolder?: boolean;
  unchecked?: boolean;
  among?: number;
  finding?: string;
  verdict?: "unsafe" | "unsure";
  candidate?: Fingerprint;
};

export type BlockedEntry = Block & { count: number; first: number; last: number };

const isFingerprint = (value: unknown) => isRecord(value) && isText(value.key) && isText(value.print);

const isEntry = (value: unknown): value is BlockedEntry =>
  isRecord(value) &&
  KINDS.some((kind) => kind === value.kind) &&
  isText(value.place) &&
  isText(value.command) &&
  [value.task, value.among].every((figure) => figure === undefined || typeof figure === "number") &&
  [value.finding, value.verdict].every((text) => text === undefined || isText(text)) &&
  (value.candidate === undefined || isFingerprint(value.candidate)) &&
  [value.isFolder, value.unchecked].every((flag) => flag === undefined || typeof flag === "boolean") &&
  [value.count, value.first, value.last].every((figure) => typeof figure === "number");

const isList = (value: unknown): value is BlockedEntry[] => Array.isArray(value) && value.every(isEntry);

const isSame = (one: Pick<Block, "kind" | "place">, other: Pick<Block, "kind" | "place">) =>
  one.kind === other.kind && one.place === other.place;

export function blockedList(folder: string) {
  const path = join(folder, "blocked.json");

  async function load(): Promise<{ entries: BlockedEntry[]; damaged?: string }> {
    const text = await readIfPresent(path);
    if (text === undefined) return { entries: [] };
    const value = parsedJson(text);
    if (isList(value)) return { entries: value };
    return { entries: [], damaged: `${shownPath(path)} is damaged. Fix it by hand or delete it` };
  }

  async function change(changed: (before: BlockedEntry[]) => BlockedEntry[]) {
    await mkdir(folder, { recursive: true, mode: 0o700 });
    using _lock = await waitForLock(join(folder, "blocked.lock"));
    const { entries, damaged } = await load();
    if (damaged !== undefined) throw new Error(damaged);
    await replaceFile(path, JSON.stringify(changed(entries), null, 2), { mode: 0o600 });
  }

  return {
    load,
    async add({ command, unchecked, ...block }: Block, now = Date.now()) {
      let isNew = false;
      await change((before) => {
        const known = before.find((entry) => isSame(entry, block));
        isNew = !known;
        const newest = { ...block, command: redactText(command).slice(0, LONGEST_COMMAND) };
        const isUnchecked = unchecked && (!known || known.unchecked);
        const seen = { count: (known?.count ?? 0) + 1, first: known?.first ?? now, last: now };
        const entry = { ...newest, ...seen, ...(isUnchecked && { unchecked: true }) };
        const others = before.filter((entry) => !isSame(entry, block));
        return [entry, ...others].toSorted((one, other) => other.last - one.last).slice(0, MOST_ENTRIES);
      });
      return isNew;
    },
    forget: (gone: Pick<Block, "kind" | "place">) => change((before) => before.filter((entry) => !isSame(entry, gone))),
  };
}
