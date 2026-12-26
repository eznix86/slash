import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectMessages, serveMessages } from "~/support/socket-messages.ts";

let directory: string;
let path: string;
let server: ReturnType<typeof serveMessages<string>>;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "pi-socket-"));
  path = join(directory, "a.sock");
  server = serveMessages({
    path,
    version: 1,
    read: (body) => (typeof body === "string" ? body : undefined),
    async handle(text, update) {
      if (text === "fail") throw new Error("it failed");
      if (text === "hang") return new Promise((resolve) => setTimeout(resolve, 100));
      for (const part of [1, 2, 3]) update(part);
      return text;
    },
  });
});
afterEach(async () => {
  await server.close();
  await rm(directory, { recursive: true, force: true });
});

test("updates come before the answer, and long messages arrive whole", async () => {
  const connection = await connectMessages(path, 1);
  const long = "é€".repeat(1_000_000);
  const updates: unknown[] = [];
  const [answer, other] = await Promise.all([connection.ask(long, (part) => updates.push(part)), connection.ask("b")]);
  expect(answer).toBe(long);
  expect(other).toBe("b");
  expect(updates).toEqual([1, 2, 3]);
  connection.close();
});

test("a failure and a request that cannot be read say why", async () => {
  const connection = await connectMessages(path, 1);
  await expect(connection.ask("fail")).rejects.toThrow("it failed");
  await expect(connection.ask(7)).rejects.toThrow("Unknown request");
  connection.close();
});

test("another protocol version gets a clear answer", async () => {
  const connection = await connectMessages(path, 2);
  await expect(connection.ask("a")).rejects.toThrow("This task speaks protocol version 1, not 2");
});

test("a socket that closes without an answer fails the request", async () => {
  const mute = Bun.listen({
    unix: join(directory, "mute.sock"),
    socket: { data: (socket) => void socket.end() },
  });
  const connection = await connectMessages(join(directory, "mute.sock"), 1);
  await expect(connection.ask("a")).rejects.toThrow("The connection closed without an answer");
  mute.stop(true);
});

test("a very long message is read in time that grows with its length", async () => {
  const connection = await connectMessages(path, 1);
  const long = "x".repeat(48_000_000);
  const started = performance.now();
  expect(await connection.ask(long)).toBe(long);
  expect(performance.now() - started).toBeLessThan(2000);
  connection.close();
});
