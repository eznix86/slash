import { lstat } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { shownPath } from "~/config/home.ts";
import { ruleHost } from "~/sandbox/sites.ts";
import { hasCode } from "~/support/files.ts";
import { isRecord, isText } from "~/support/guards.ts";
import { parsedJson } from "~/support/parsed-json.ts";

export type Entry = { value: string; written: string; file: string };

export type Lists = { allow: Entry[]; deny: Entry[]; write: Entry[]; hide: Entry[] };

export type ListName = keyof Lists;

export type OwnRules = ({ kind: "read" } & Lists) | { kind: "broken"; say: string };

type Checked = { value: string } | { wrong: string };

function site(written: string, list: string): Checked {
  if (written === "*" && list === "deny") return { value: written };
  const value = ruleHost(written);
  if (value === undefined) {
    return {
      wrong: 'is not a host name. Write it as "api.github.com" or "*.github.com", with no scheme, port or path',
    };
  }
  return { value };
}

function place(written: string, home: string): Checked {
  const isPlaced = written.startsWith("/") || written.startsWith("~/");
  if (!isPlaced) return { wrong: 'is not a full path. Start it with "/" or "~/"' };
  if (/[*?]/.test(written) || written.split("/").includes("..")) {
    return { wrong: 'holds "*", "?" or "..". Name one file or folder, a folder covers all under it' };
  }
  return { value: resolve(written.startsWith("~/") ? join(home, written.slice(2)) : written) };
}

const KEYS = { sites: ["allow", "deny"], files: ["write", "hide"] } as const;

class Wrong extends Error {}

function keysOf(value: unknown, known: readonly string[], name: string) {
  if (!isRecord(value)) throw new Wrong(`${name} must be an object in { }`);
  const unknown = Object.keys(value).find((key) => !known.includes(key));
  if (unknown !== undefined) {
    throw new Wrong(`${name} has the unknown key ${JSON.stringify(unknown)}. The keys are ${known.join(" and ")}`);
  }
  return value;
}

function listOf(value: unknown, name: string) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every(isText)) throw new Wrong(`${name} must be a list of texts in [ ]`);
  return value;
}

const TOKENS = /"(?:\\.|[^"\\])*"|[{}[\]:,]/g;

function repeatedKey(text: string) {
  const open: (Set<string> | undefined)[] = [];
  let last = "";
  for (const [token] of text.matchAll(TOKENS)) {
    if (token === "{") open.push(new Set());
    if (token === "[") open.push(undefined);
    if (token === "}" || token === "]") open.pop();
    if (token === ":") {
      const key = JSON.parse(last) as string;
      if (open.at(-1)?.has(key)) return key;
      open.at(-1)?.add(key);
    }
    last = token;
  }
  return undefined;
}

function entries(text: string, file: string, home: string): Lists {
  const parsed = parsedJson(text);
  if (parsed === undefined) throw new Wrong("it is not valid JSON");
  const twice = repeatedKey(text);
  if (twice !== undefined) throw new Wrong(`the key ${JSON.stringify(twice)} is there twice. Join the two into one`);
  const top = keysOf(parsed, Object.keys(KEYS), "the file");
  const group = (name: "sites" | "files") => keysOf(top[name] === undefined ? {} : top[name], KEYS[name], name);
  const sites = group("sites");
  const files = group("files");
  const checked = (value: unknown, name: string, check: (written: string) => Checked) =>
    listOf(value, name).map((written): Entry => {
      const found = check(written);
      if ("wrong" in found) throw new Wrong(`${name} has ${JSON.stringify(written)}, which ${found.wrong}`);
      return { value: found.value, written, file };
    });
  return {
    allow: checked(sites.allow, "sites.allow", (written) => site(written, "allow")),
    deny: checked(sites.deny, "sites.deny", (written) => site(written, "deny")),
    write: checked(files.write, "files.write", (written) => place(written, home)),
    hide: checked(files.hide, "files.hide", (written) => place(written, home)),
  };
}

export function wrongRules(text: string) {
  try {
    entries(text, "", homedir());
    return undefined;
  } catch (error) {
    if (!(error instanceof Wrong)) throw error;
    return error.message;
  }
}

async function textOf(path: string) {
  try {
    await lstat(path);
  } catch (error) {
    if (hasCode(error, "ENOENT") || hasCode(error, "ENOTDIR")) return undefined;
    throw error;
  }
  return Bun.file(path).text();
}

export async function readOwnRules(paths: readonly string[], home = homedir()): Promise<OwnRules> {
  const all: Lists = { allow: [], deny: [], write: [], hide: [] };
  for (const path of paths) {
    const file = shownPath(path);
    try {
      const text = await textOf(path);
      if (text === undefined) continue;
      const found = entries(text, file, home);
      for (const list of ["allow", "deny", "write", "hide"] as const) all[list].push(...found[list]);
    } catch (error) {
      const why = error instanceof Wrong ? error.message : "it cannot be read";
      return { kind: "broken", say: `${file}: ${why}. Fix the file or delete it, then run the command again` };
    }
  }
  return { kind: "read", ...all };
}

export const named = ({ written, file }: Entry, list: string) => `${JSON.stringify(written)} in ${list} of ${file}`;
