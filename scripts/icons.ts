import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";

const root = join(import.meta.dir, "..");
const svg = await Bun.file(join(root, "docs", "public", "logo.svg")).text();

const RECT = /<rect x="(\d+)" y="(\d+)" width="(\d+)" height="1" fill="#(\w{6})"/g;
const BACKGROUND = [9, 9, 11, 255];
const CLEAR = [0, 0, 0, 0];
const CELLS = 15;

const rects = [...svg.matchAll(RECT)].map(([, x, y, width, fill]) => ({
  x: Number(x),
  y: Number(y),
  width: Number(width),
  color: [...Buffer.from(fill!, "hex"), 255],
}));

function colorAt(size: number, x: number, y: number) {
  const margin = size * 0.1;
  const radius = size * 0.18;
  const nearest = (point: number) => Math.min(Math.max(point, margin + radius), size - margin - radius);
  const cell = ((size - 2 * margin) * 0.62) / CELLS;
  const offset = (size - CELLS * cell) / 2;
  const column = (x - offset) / cell;
  const row = (y - offset) / cell;
  const mark = rects.find((rect) => rect.x <= column && column < rect.x + rect.width && Math.floor(row) === rect.y);
  if (mark) return mark.color;
  return Math.hypot(x - nearest(x), y - nearest(y)) <= radius ? BACKGROUND : CLEAR;
}

function chunk(type: string, data: Uint8Array) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const framed = Buffer.alloc(body.length + 8);
  framed.writeUInt32BE(data.length, 0);
  body.copy(framed, 4);
  framed.writeUInt32BE(crc32(body), body.length + 4);
  return framed;
}

function png(size: number) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const lines = Array.from({ length: size }, (_, y) => [
    0,
    ...Array.from({ length: size }, (_, x) => colorAt(size, x + 0.5, y + 0.5)).flat(),
  ]);
  return Buffer.concat([
    Buffer.from("\x89PNG\r\n\x1a\n", "latin1"),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.from(lines.flat()), { level: 9 })),
    chunk("IEND", new Uint8Array()),
  ]);
}

const temporary = await mkdtemp(join(tmpdir(), "slash-icons-"));
const iconset = join(temporary, "slash.iconset");
try {
  await mkdir(iconset);
  for (const points of [16, 32, 128, 256, 512]) {
    await Bun.write(join(iconset, `icon_${points}x${points}.png`), png(points));
    await Bun.write(join(iconset, `icon_${points}x${points}@2x.png`), png(points * 2));
  }
  await Bun.$`iconutil -c icns -o ${join(root, "assets", "slash.icns")} ${iconset}`;
  await Bun.write(join(root, "assets", "logo.png"), png(256));
} finally {
  await rm(temporary, { recursive: true, force: true });
}
