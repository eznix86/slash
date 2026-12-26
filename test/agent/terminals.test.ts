import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import type { ToolExecutionApi, Tx } from "@earendil-works/pi-durable";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTerminals } from "~/agent/terminals/terminals.ts";
import { isAlive, until } from "~test/support/background.ts";

const before = { HOME: process.env.HOME, SHELL: process.env.SHELL };
let folder: string;

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "terminal-"));
  Object.assign(process.env, { HOME: folder, SHELL: "/bin/sh" });
});
afterAll(async () => {
  Object.assign(process.env, before);
  await rm(folder, { recursive: true, force: true });
});

test("a terminal that opens while the terminals end is not left running", async () => {
  const committing = Promise.withResolvers<void>();
  const tx = { doc: async () => ({ next: 1, open: [] }) } as unknown as Tx;
  const api = {
    conversationId: 1,
    now: () => 0,
    commit: async (work: (tx: Tx) => Promise<unknown>) => {
      await committing.promise;
      return work(tx);
    },
  } as unknown as ToolExecutionApi;
  const terminals = createTerminals({
    harness: () => undefined as never,
    root: () => ({ id: 1 }) as never,
    changed() {},
    warn() {},
  });
  const pidFile = join(folder, "pid");
  const size = { columns: 80, rows: 24 };
  const open = () => terminals.open({ command: `echo $$ >${pidFile}; sleep 30`, size, cwd: folder }, api, context);
  const opening = open().then(
    () => "opened",
    (error: Error) => error.message,
  );
  const pid = await until(() => (existsSync(pidFile) ? Number(readFileSync(pidFile, "utf8")) || undefined : undefined));
  await terminals[Symbol.asyncDispose]();
  committing.resolve();
  expect(await opening).toBe("The terminals are closing");
  await until(() => !isAlive(pid) || undefined);
  expect(terminals.infos()).toEqual([]);
  await expect(open()).rejects.toThrow("The terminals are closing");
});
