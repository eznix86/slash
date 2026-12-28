import { appendFileSync, chmodSync, closeSync, fstatSync, mkdirSync, openSync, readSync } from "node:fs";
import { join } from "node:path";
import type { Read, Verdict } from "~/inspect/types.ts";
import { isRecord } from "~/support/guards.ts";
import { waitForLock } from "~/support/lock.ts";
import { parsedJson } from "~/support/parsed-json.ts";
import { readIfPresent } from "~/support/files.ts";

export const CHECK = 3;
const DAY_MS = 86_400_000;

export type Line = {
  key: string;
  print: string;
  verdict: Verdict;
  finding: string;
  file: string;
  read: Read;
  model: string;
  date: string;
  check: number;
  reported?: string;
};

export type Known = { key: string; print: string };

const isLine = (value: unknown): value is Line =>
  isRecord(value) &&
  ["key", "print", "finding", "file", "model", "date"].every((name) => typeof value[name] === "string") &&
  ["safe", "unsafe", "unsure"].includes(value.verdict as string) &&
  ["model", "quick", "person"].includes(value.read as string) &&
  typeof value.check === "number";

const identity = ({ key, print }: Known) => (key.startsWith("script:") ? `script ${print}` : `${key} ${print}`);

export const isFromToday = (date: string | undefined, now: number) =>
  date !== undefined && now - Date.parse(date) < DAY_MS;

function endsTorn(path: string) {
  const file = openSync(path, "a+");
  try {
    const { size } = fstatSync(file);
    if (size === 0) return false;
    const last = Buffer.alloc(1);
    readSync(file, last, 0, 1, size - 1);
    return last[0] !== "\n".charCodeAt(0);
  } finally {
    closeSync(file);
  }
}

export function openLog(home: string) {
  const path = join(home, "inspected.jsonl");

  async function answers(now: number) {
    const lines = (await readIfPresent(path))?.split("\n") ?? [];
    const latest = new Map<string, Line>();
    for (const line of lines.map(parsedJson)) if (isLine(line)) latest.set(identity(line), line);
    return (known: Known) => {
      const line = latest.get(identity(known));
      if (line?.read === "person") return line;
      if (!line || line.check !== CHECK) return undefined;
      return line.verdict === "unsure" && !isFromToday(line.date, now) ? undefined : line;
    };
  }

  async function add(lines: Line[]) {
    if (lines.length === 0) return;
    mkdirSync(home, { recursive: true, mode: 0o700 });
    using _lock = await waitForLock(`${path}.lock`);
    const start = endsTorn(path) ? "\n" : "";
    appendFileSync(path, start + lines.map((line) => `${JSON.stringify(line)}\n`).join(""), { mode: 0o600 });
    chmodSync(path, 0o600);
  }

  function accepted(candidates: Known[]) {
    const date = new Date().toISOString();
    const answer = { verdict: "safe", finding: "you accepted it", file: "", read: "person", model: "" } as const;
    return add(candidates.map(({ key, print }) => ({ key, print, ...answer, date, check: CHECK })));
  }

  return { path, answers, add, accepted };
}
