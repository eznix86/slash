import { cp, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative } from "node:path";
import { keys } from "~test/support/releases.ts";
import { scripts } from "~root/package.json";

const repository = join(import.meta.dir, "..", "..");

async function copiedWithTestKey() {
  const copy = await mkdtemp(join(tmpdir(), "pi-build-"));
  for (const part of ["src", "assets", "test/support", "package.json", "tsconfig.json"]) {
    await cp(join(repository, part), join(copy, part), { recursive: true });
  }
  await symlink(join(repository, "node_modules"), join(copy, "node_modules"));
  const publicKey = `export const PUBLIC_KEY = ${JSON.stringify(keys.publicKey)};\n`;
  await writeFile(join(copy, "src", "updates", "public-key.ts"), publicKey);
  return copy;
}

export async function compileLikeTheRelease(entry: string, outfile: string) {
  const source = isAbsolute(entry) ? relative(repository, entry) : entry;
  const [, ...flags] = scripts.build.replace("./src/main.ts", source).replace("dist/slash", outfile).split(" ");
  const copy = await copiedWithTestKey();
  try {
    const build = Bun.spawn([process.execPath, ...flags], { cwd: copy, stdout: "pipe", stderr: "pipe" });
    const [stderr, exitCode] = await Promise.all([new Response(build.stderr).text(), build.exited]);
    if (exitCode !== 0) throw new Error(stderr);
  } finally {
    await rm(copy, { recursive: true, force: true });
  }
}
