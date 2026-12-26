import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectMessages, serveMessages, within } from "~/support/socket-messages.ts";

test("an update waits until a reader that stopped takes it, and ends when the reader goes", async () => {
  const directory = await mkdtemp(join(tmpdir(), "pi-slow-"));
  const path = join(directory, "a.sock");
  const sent: number[] = [];
  const over = Promise.withResolvers<void>();
  const server = serveMessages({
    path,
    version: 1,
    read: (body) => body,
    async handle(_body, update) {
      const large = "x".repeat(1_000_000);
      for (let part = 0; part < 100; part++) {
        await update(large);
        sent.push(part);
      }
      over.resolve();
      return {};
    },
  });
  const reader = await Bun.connect({ unix: path, socket: { data() {} } });
  try {
    reader.pause();
    reader.write(`${JSON.stringify({ kind: "hello", version: 1 })}\n`);
    reader.write(`${JSON.stringify({ kind: "request", id: 1, body: "go" })}\n`);
    await Bun.sleep(300);
    expect(sent.length).toBeLessThan(5);
    reader.terminate();
    await within(2000, over.promise);
    const connection = await connectMessages(path, 1);
    connection.close();
  } finally {
    await server.close();
    await rm(directory, { recursive: true, force: true });
  }
});
