import { expect, test } from "bun:test";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { App } from "~/app.ts";
import { openTask } from "~/commands/tasks/open-task.ts";
import { serveMessages } from "~/support/socket-messages.ts";
import { PROTOCOL_VERSION, readRequest } from "~/tasks/protocol.ts";
import { openTaskStore } from "~/tasks/store.ts";

const OPENED = {
  kind: "opened",
  model: { provider: "faux", modelId: "small" },
  thinking: { levels: [] },
  firstLine: "first line",
  warnings: [],
};

test("a task that is attached to is timed by its host", async () => {
  const cwd = process.cwd();
  const directory = await realpath(await mkdtemp(join(tmpdir(), "attach-")));
  const store = openTaskStore({ directory });
  const socket = store.newSocketPath();
  const session = join(directory, "sessions", "1");
  const task = store.create({ session, folder: directory, title: "t", startedAt: 0, socket: basename(socket) });
  const server = serveMessages({
    path: socket,
    version: PROTOCOL_VERSION,
    read: readRequest,
    async handle(request, update) {
      if (request.kind === "attach") update(OPENED);
      return {};
    },
  });
  const terminal = { intro() {}, warn() {}, useThinking: () => ({ async [Symbol.asyncDispose]() {} }) };
  const app = { home: { directory }, terminal } as unknown as App;

  try {
    const stay = await openTask(app, store.read(task.id)!);
    await stay.conversation[Symbol.asyncDispose]();

    expect(stay).toMatchObject({ kind: "hosted", timedBy: "host" });
  } finally {
    process.chdir(cwd);
    await server.close();
    task[Symbol.dispose]();
    await rm(directory, { recursive: true, force: true });
  }
});
