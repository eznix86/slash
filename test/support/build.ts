import { join } from "node:path";
import { scripts } from "~root/package.json";

const repository = join(import.meta.dir, "..", "..");

export async function compileLikeTheRelease(entry: string, outfile: string) {
  const [, ...flags] = scripts.build.replace("./src/main.ts", entry).replace("dist/slash", outfile).split(" ");
  const build = Bun.spawn([process.execPath, ...flags], { cwd: repository, stdout: "pipe", stderr: "pipe" });
  const [stderr, exitCode] = await Promise.all([new Response(build.stderr).text(), build.exited]);
  if (exitCode !== 0) throw new Error(stderr);
}
