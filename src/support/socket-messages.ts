import { chmodSync, rmSync } from "node:fs";
import { messageOf } from "~/support/message-of.ts";
import { parsedJson } from "~/support/parsed-json.ts";

type FromClient = { kind: "hello"; version: number } | { kind: "request"; id: number; body: unknown };

type FromServer =
  | { kind: "update"; id: number; body: unknown }
  | { kind: "answer"; id: number; body: unknown }
  | { kind: "failed"; id: number; reason: string; ended?: boolean }
  | { kind: "refused"; reason: string };

type Socket = Bun.Socket<unknown>;

const CLOSE_WAIT_MS = 1000;

export class Refused extends Error {}

export class Declined extends Error {}

export class Ended extends Declined {}

export type Peer = { closed: Promise<void> };

export type ServeOptions<Request> = {
  path: string;
  version: number;
  older?: { versions: readonly number[]; serves: (request: Request) => boolean };
  read: (body: unknown) => Request | undefined;
  handle: (request: Request, update: (body: unknown) => Promise<void>, peer: Peer) => Promise<unknown>;
};

export function serveMessages<Request>({ path, version, older, read, handle }: ServeOptions<Request>) {
  const peers = new Map<Socket, ReturnType<typeof serverPeer>>();
  const answering = new Set<Promise<void>>();

  const otherVersion = (theirs: number) => `This task speaks protocol version ${version}, not ${theirs}`;

  function serverPeer(socket: Socket) {
    const channel = lineChannel<FromServer>(socket);
    const closed = Promise.withResolvers<void>();
    let greeted: number | undefined;
    const peer: Peer = { closed: closed.promise };

    function answer(id: number, body: unknown) {
      const request = read(body);
      if (request === undefined) return channel.send({ kind: "failed", id, reason: "Unknown request" });
      if (greeted !== version && !older?.serves(request)) {
        return channel.send({ kind: "failed", id, reason: otherVersion(greeted!) });
      }
      const update = (body: unknown) => channel.send({ kind: "update", id, body });
      const answered = handle(request, update, peer).then(
        (result) => channel.send({ kind: "answer", id, body: result }),
        (error: unknown) =>
          channel.send({ kind: "failed", id, reason: messageOf(error), ended: error instanceof Ended }),
      );
      answering.add(answered);
      void answered.finally(() => answering.delete(answered));
    }

    function receive(message: unknown) {
      if (!isFromClient(message)) return socket.end();
      if (message.kind === "request") return greeted === undefined ? socket.end() : answer(message.id, message.body);
      const isServed = message.version === version || older?.versions.includes(message.version);
      if (isServed) return void (greeted = message.version);
      void channel.send({ kind: "refused", reason: otherVersion(message.version) });
      channel.end();
    }

    return { channel, receive, closed };
  }

  const server = Bun.listen({
    unix: path,
    socket: {
      open: (socket: Socket) => void peers.set(socket, serverPeer(socket)),
      data(socket: Socket, chunk: Buffer) {
        const peer = peers.get(socket);
        if (!peer) return;
        for (const message of peer.channel.read(chunk)) peer.receive(message);
      },
      drain: (socket: Socket) => peers.get(socket)?.channel.flush(),
      close(socket: Socket) {
        peers.get(socket)?.channel.drop();
        peers.get(socket)?.closed.resolve();
        peers.delete(socket);
      },
      error: (socket: Socket) => void socket.end(),
    },
  });
  chmodSync(path, 0o600);

  return {
    async close() {
      await within(CLOSE_WAIT_MS, Promise.allSettled(answering)).catch(() => {});
      server.stop();
      const closing = [...peers.values()].map((peer) => {
        peer.channel.end();
        return peer.closed.promise;
      });
      await within(CLOSE_WAIT_MS, Promise.all(closing)).catch(() => {});
      server.stop(true);
      rmSync(path, { force: true });
    },
  };
}

export async function connectMessages(path: string, version: number) {
  type Waiting = { answer: PromiseWithResolvers<unknown>; update?: (body: unknown) => void };
  const waiting = new Map<number, Waiting>();
  let channel: ReturnType<typeof lineChannel<FromClient>> | undefined;
  let lost: Error | undefined;
  let asked = 0;

  function fail(error: Error) {
    lost ??= error;
    for (const { answer } of waiting.values()) answer.reject(lost);
    waiting.clear();
  }

  function receive(message: unknown) {
    if (!isFromServer(message)) return fail(new Error("The answer could not be read"));
    if (message.kind === "refused") return fail(new Refused(message.reason));
    const request = waiting.get(message.id);
    if (!request) return;
    if (message.kind === "update") return request.update?.(message.body);
    waiting.delete(message.id);
    if (message.kind === "answer") request.answer.resolve(message.body);
    else request.answer.reject(new (message.ended ? Ended : Declined)(message.reason));
  }

  const closed = () => fail(new Error("The connection closed without an answer"));
  const socket = await Bun.connect({
    unix: path,
    socket: {
      open(socket: Socket) {
        channel = lineChannel<FromClient>(socket);
        channel.send({ kind: "hello", version });
      },
      data(_socket: Socket, chunk: Buffer) {
        for (const message of channel!.read(chunk)) receive(message);
      },
      drain: () => channel?.flush(),
      close: closed,
      end: closed,
      error: closed,
    },
  });

  return {
    ask(body: unknown, update?: (body: unknown) => void) {
      if (lost) return Promise.reject(lost);
      const id = ++asked;
      const answer = Promise.withResolvers<unknown>();
      waiting.set(id, { answer, update });
      channel!.send({ kind: "request", id, body });
      return answer.promise;
    },
    isLost: () => lost !== undefined,
    close() {
      closed();
      void socket.end();
    },
  };
}

export type Connection = Awaited<ReturnType<typeof connectMessages>>;

export async function within<T>(milliseconds: number, wait: Promise<T>) {
  const late = Promise.withResolvers<never>();
  const timer = setTimeout(() => late.reject(new Error("No answer in time")), milliseconds);
  try {
    return await Promise.race([wait, late.promise]);
  } finally {
    clearTimeout(timer);
  }
}

function lineChannel<Sent>(socket: Socket) {
  const decoder = new TextDecoder();
  const unsent: Uint8Array[] = [];
  const awaiting: (() => void)[] = [];
  let partial: string[] = [];
  let isEnding = false;

  function flush() {
    while (unsent.length > 0) {
      const next = unsent[0]!;
      const written = socket.write(next);
      if (written < 0) unsent.length = 0;
      else if (written < next.length) return void (unsent[0] = next.subarray(written));
      else unsent.shift();
    }
    release();
    if (isEnding) socket.end();
  }

  function release() {
    for (const taken of awaiting.splice(0)) taken();
  }

  return {
    flush,
    send(message: Sent) {
      if (isEnding) return Promise.resolve();
      unsent.push(Buffer.from(`${JSON.stringify(message)}\n`));
      const { promise, resolve } = Promise.withResolvers<void>();
      awaiting.push(resolve);
      flush();
      return promise;
    },
    drop() {
      unsent.length = 0;
      isEnding = true;
      release();
    },
    read(chunk: Uint8Array) {
      const [head, ...lines] = decoder.decode(chunk, { stream: true }).split("\n");
      partial.push(head!);
      if (lines.length === 0) return [];
      lines.unshift(partial.join(""));
      partial = [lines.pop()!];
      return lines.map(parsedJson);
    },
    end() {
      isEnding = true;
      flush();
    },
  };
}

function isFromClient(value: unknown): value is FromClient {
  const message = value as Partial<Record<string, unknown>> | null | undefined;
  if (message?.kind === "hello") return typeof message.version === "number";
  return message?.kind === "request" && typeof message.id === "number";
}

function isFromServer(value: unknown): value is FromServer {
  const message = value as Partial<Record<string, unknown>> | null | undefined;
  if (message?.kind === "refused") return typeof message.reason === "string";
  if (typeof message?.id !== "number") return false;
  if (message.kind === "failed") return typeof message.reason === "string";
  return message.kind === "answer" || message.kind === "update";
}
