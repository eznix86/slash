import { appendFileSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hasCode } from "~/support/files.ts";

const LARGEST_LOG = 64 * 1024;
const KEPT_OF_A_LOG = 32 * 1024;

export type Tail = { lines: number; characters: number };

export function lastOf(text: string, { lines, characters }: Tail) {
  const last = text.trimEnd().split("\n").slice(-lines).join("\n");
  return last.slice(-characters).toWellFormed();
}

export function jobLogs(session: string) {
  const directory = join(session, "jobs");
  const file = (job: number) => join(directory, `${job}.log`);

  const create = () => mkdirSync(directory, { recursive: true, mode: 0o700 });

  function trim(job: number) {
    const all = readFileSync(file(job));
    let from = all.length - KEPT_OF_A_LOG;
    while (isInsideACharacter(all[from])) from++;
    writeFileSync(file(job), all.subarray(from));
  }

  function content(job: number) {
    try {
      return readFileSync(file(job), "utf8");
    } catch (error) {
      if (hasCode(error, "ENOENT")) return "";
      throw error;
    }
  }

  return {
    append(job: number, text: string) {
      create();
      appendFileSync(file(job), text, { mode: 0o600 });
      if (statSync(file(job)).size > LARGEST_LOG) trim(job);
    },
    leftoversMark(job: number) {
      create();
      const mark = join(directory, `${job}.left`);
      rmSync(mark, { force: true });
      return mark;
    },
    tail: (job: number, limits: Tail) => lastOf(content(job), limits),
  };
}

function isInsideACharacter(byte: number | undefined) {
  return byte !== undefined && (byte & 0xc0) === 0x80;
}

export type JobLogs = ReturnType<typeof jobLogs>;
