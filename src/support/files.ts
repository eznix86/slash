import { chmod, readFile, rename, writeFile } from "node:fs/promises";

export function hasCode(error: unknown, code: string) {
  return error instanceof Error && "code" in error && error.code === code;
}

export async function readIfPresent(path: string) {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (!hasCode(error, "ENOENT")) throw error;
    return undefined;
  }
}

export async function replaceFile(path: string, text: string, { mode }: { mode?: number } = {}) {
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, text, { mode: 0o600 });
  if (mode !== undefined) await chmod(temporary, mode);
  await rename(temporary, path);
}
