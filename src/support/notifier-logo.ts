import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import logo from "~root/assets/logo.png" with { type: "file" };

export function logoIn(folder: string) {
  const path = join(folder, "logo.png");
  try {
    if (existsSync(path)) return path;
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const temporary = `${path}.${process.pid}.tmp`;
    writeFileSync(temporary, readFileSync(logo));
    renameSync(temporary, path);
    return path;
  } catch {
    return undefined;
  }
}
