import { expect, test } from "bun:test";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileCredentialStore } from "~/auth/credentials.ts";

const worker = join(import.meta.dir, "..", "support", "refresh-worker.ts");

test("refreshes from two processes run one at a time and the file stays private", async () => {
  const directory = await mkdtemp(join(tmpdir(), "pi-credentials-"));
  const path = join(directory, "auth.json");
  const lockPath = join(directory, "auth.lock");
  try {
    const workers = [1, 2].map(() => Bun.spawn([process.execPath, worker, path, lockPath], { stderr: "inherit" }));
    expect(await Promise.all(workers.map((child) => child.exited))).toEqual([0, 0]);
    expect(await new FileCredentialStore(path, lockPath).read("anthropic")).toMatchObject({ refresh: "20" });
    expect((await stat(path)).mode & 0o777).toBe(0o600);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 30_000);
