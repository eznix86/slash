import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import type { ToolExecutionApi } from "@earendil-works/pi-durable";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSession } from "~/agent/terminals/session.ts";
import type { Terminals } from "~/agent/terminals/terminals.ts";
import { terminalTools } from "~/agent/terminals/tool.ts";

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

test("read waits for the visitor, as type does, and says that they typed", async () => {
  const size = { columns: 80, rows: 24 };
  const session = createSession({ name: "t1", line: "cat", cwd: folder, size, ended() {}, userTyped() {} });
  const terminals = { get: () => ({ job: 1, name: "t1", title: "cat", startedAt: 0, session }) };
  const tool = terminalTools(terminals as unknown as Terminals).tools![0]!;
  try {
    await session.visit({ kind: "enter", ...size });
    let isDone = false;
    const reading = tool.execute({ action: "read", id: "t1" }, {} as ToolExecutionApi, context).then((result) => {
      isDone = true;
      return JSON.stringify(result);
    });
    await session.visit({ kind: "type", keys: Buffer.from("secret\r").toString("base64") });
    await session.settle({ until: "secret", milliseconds: 3000 });
    await Bun.sleep(800);
    expect(isDone).toBe(false);
    await session.visit({ kind: "leave" });
    expect(await reading).toContain("The user typed in this terminal while you waited.");
  } finally {
    await session.end();
  }
});

const KEY = "AKIAIOSFODNN7EXAMPLEwJalrXUtnFEMIK7MDENGbPxRfiCY";

test.each([
  ["on one row", 80],
  ["cut by the narrower screen after the visit", 30],
])("what the user typed in a visit is not shown to the agent, %s", async (_name, columns) => {
  const line = "printf 'key: '; read a; echo \"got $a.\"; read b; cat";
  const session = createSession({
    name: "t1",
    line,
    cwd: folder,
    size: { columns, rows: 10 },
    ended() {},
    userTyped() {},
  });
  const terminals = { get: () => ({ job: 1, name: "t1", title: "cat", startedAt: 0, session }) };
  const tool = terminalTools(terminals as unknown as Terminals).tools![0]!;
  try {
    await session.settle({ until: "key:", milliseconds: 5000 });
    await session.visit({ kind: "enter", columns: 120, rows: 10 });
    const typed = `${KEY.slice(0, 4)}x\x7f${KEY.slice(4)}\rshort\r`;
    await session.visit({ kind: "type", keys: Buffer.from(typed).toString("base64") });
    await session.settle({ until: "short", milliseconds: 5000 });
    await session.visit({ kind: "leave" });
    const read = await tool.execute({ action: "read", id: "t1" }, {} as ToolExecutionApi, context);
    const seen = JSON.stringify(read);
    expect(seen).toContain("[typed by the user]");
    expect(seen).not.toContain("AKIAIOSF");
    expect(seen).toContain("short");
  } finally {
    await session.end();
  }
});
