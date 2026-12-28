import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { gunzipSync } from "node:zlib";
import { Refusal } from "~/inspect/types.ts";
import { hasCode } from "~/support/files.ts";

export const MOST_UNPACKED = 300 * 1024 * 1024;

const BLOCK = 512;
const ODD = "the archive cannot be read the way npm reads it";
const BROKEN = "the archive is broken";

type Entry = { path: string; type: string; body: Buffer };

function field(header: Buffer, from: number, length: number) {
  const bytes = header.subarray(from, from + length);
  const end = bytes.indexOf(0);
  return bytes.toString("utf8", 0, end < 0 ? length : end);
}

function octal(header: Buffer, from: number, length: number) {
  const digits = field(header, from, length).trim();
  if (!/^[0-7]*$/.test(digits)) throw new Refusal(BROKEN);
  return Number.parseInt(digits || "0", 8);
}

function sizeIn(header: Buffer) {
  if (!(header[124]! & 0x80)) return octal(header, 124, 12);
  if (header[124] !== 0x80) throw new Refusal(BROKEN);
  return header.subarray(125, 136).reduce((size, byte) => size * 256 + byte, 0);
}

function isWhole(header: Buffer) {
  const sum = header.reduce((total, byte, at) => total + (at >= 148 && at < 156 ? 32 : byte), 0);
  return sum === octal(header, 148, 8);
}

function paxRecords(body: Buffer) {
  const records: [string, string][] = [];
  for (let at = 0; at < body.length;) {
    const space = body.indexOf(32, at);
    const length = Number(body.toString("utf8", at, space));
    if (space < 0 || !Number.isSafeInteger(length) || length <= 0 || body[at + length - 1] !== 10) {
      throw new Refusal(BROKEN);
    }
    const record = body.toString("utf8", space + 1, at + length - 1);
    const equals = record.indexOf("=");
    records.push([record.slice(0, equals), record.slice(equals + 1)]);
    at += length;
  }
  return records;
}

function namedBy(type: string, body: Buffer) {
  if (type === "L") return [field(body, 0, body.length)];
  const records = paxRecords(body);
  if (records.some(([key]) => key === "size" || (type === "g" && key === "path"))) throw new Refusal(ODD);
  return records.filter(([key]) => key === "path").map(([, value]) => value);
}

function pathIn(header: Buffer) {
  const own = field(header, 0, 100);
  if (field(header, 257, 6) !== "ustar") return own;
  const prefix = field(header, 345, header[475] === 0 ? 130 : 155);
  return prefix ? `${prefix}/${own}` : own;
}

function* entriesIn(tar: Buffer): Generator<Entry> {
  const named: string[] = [];
  let at = 0;
  for (; at + BLOCK <= tar.length;) {
    const header = tar.subarray(at, at + BLOCK);
    if (header.every((byte) => byte === 0)) break;
    const size = sizeIn(header);
    const isShort = !Number.isSafeInteger(size) || size < 0 || at + BLOCK + size > tar.length;
    if (isShort || !isWhole(header)) throw new Refusal(BROKEN);
    const body = tar.subarray(at + BLOCK, at + BLOCK + size);
    const type = field(header, 156, 1) || "0";
    at += BLOCK + Math.ceil(size / BLOCK) * BLOCK;
    if (type === "x" || type === "g" || type === "L") {
      named.push(...namedBy(type, body));
      if (named.length > 1) throw new Refusal(ODD);
    } else {
      yield { path: named.pop() ?? pathIn(header), type, body };
    }
  }
  if (tar.subarray(at).some((byte) => byte !== 0)) throw new Refusal(BROKEN);
}

function tarOf(packed: Uint8Array, most: number) {
  try {
    return gunzipSync(packed, { maxOutputLength: most });
  } catch (error) {
    if (hasCode(error, "ERR_BUFFER_TOO_LARGE")) {
      throw new Refusal(`it unpacks to over ${Math.floor(most / 1024 / 1024)} MB`);
    }
    throw new Refusal("the archive is broken");
  }
}

function inside(path: string, isFolder: boolean) {
  const parts = (isFolder ? path.replace(/\/$/, "") : path).split("/");
  if (path.startsWith("/") || parts.includes("..")) throw new Refusal("the archive names a place outside itself");
  if (parts.includes("") || parts.includes(".")) throw new Refusal(ODD);
  return parts.slice(1);
}

function* filesIn(tar: Buffer) {
  const seen = new Set<string>();
  for (const { path, type, body } of entriesIn(tar)) {
    if (type !== "0" && type !== "7" && type !== "5") throw new Refusal("the archive holds a link or a device");
    const parts = inside(path, type === "5");
    if (type === "5" || parts.length === 0) continue;
    const name = parts.join("/").normalize("NFC").toLowerCase();
    if (seen.has(name)) throw new Refusal("the archive holds the same name twice");
    seen.add(name);
    yield { parts, body };
  }
}

export const pathsIn = (packed: Uint8Array, most = MOST_UNPACKED) =>
  new Set([...filesIn(tarOf(packed, most))].map(({ parts }) => parts.join("/")));

export async function unpack(packed: Uint8Array, into: string, most = MOST_UNPACKED) {
  await mkdir(into, { recursive: true, mode: 0o700 });
  for (const { parts, body } of filesIn(tarOf(packed, most))) {
    const target = join(into, ...parts);
    try {
      await mkdir(dirname(target), { recursive: true, mode: 0o700 });
      await writeFile(target, body, { mode: 0o600 });
    } catch {
      throw new Refusal("the archive cannot be unpacked");
    }
  }
}
