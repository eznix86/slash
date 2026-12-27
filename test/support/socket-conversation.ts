import { appendFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performCall } from "~/agent/conversation-calls.ts";
import type { Conversation } from "~/agent/conversation.ts";
import type { LocalOptions } from "~/agent/local-conversation.ts";
import type { Agent } from "~/agent/open-agent.ts";
import { type Link, remoteConversation } from "~/agent/remote-conversation.ts";
import { serveWatches } from "~/agent/serve-conversation.ts";
import { connectMessages, serveMessages } from "~/support/socket-messages.ts";
import { PROTOCOL_VERSION, readRequest, type Request } from "~/tasks/protocol.ts";

type Direct = (agent: Agent, options: LocalOptions) => Conversation;

export function overSocket(direct: Direct): Direct {
  return (agent, options) => {
    const inner = direct(agent, options);
    const watches = serveWatches(inner);
    const path = join(tmpdir(), `${crypto.randomUUID().slice(0, 13)}.sock`);
    const server = serveMessages({
      path,
      version: PROTOCOL_VERSION,
      read: readRequest,
      async handle(request, update) {
        if (request.kind === "call") return performCall(inner, request.call);
        if (request.kind === "watch") await watches.serve(request.watch, update, request.of);
        else if (request.kind === "unwatch") await watches.stop(request.watch);
        else throw new Error(`Not a call: ${request.kind}`);
        return {};
      },
    });
    const connecting = connectMessages(path, PROTOCOL_VERSION);

    async function ask(request: Request, update?: (body: unknown) => void) {
      appendFileSync(
        join(process.env.SLASH_HOME!, "wired"),
        `${request.kind === "call" ? request.call.name : request.kind}\n`,
      );
      return (await connecting).ask(request, update);
    }

    const link: Link = {
      call: (call) => ask({ kind: "call", call }),
      watch: (watch, update, of) => ask({ kind: "watch", watch, of }, update),
      unwatch: (watch) => ask({ kind: "unwatch", watch }),
    };

    async function close() {
      appendFileSync(join(process.env.SLASH_HOME!, "wired"), "close\n");
      (await connecting).close();
      await watches.stopAll();
      await server.close();
      await rm(path, { force: true });
      await inner[Symbol.asyncDispose]();
    }

    const remote = remoteConversation({ session: inner.session, link, close });
    return { ...remote, hasUnfinishedRun: inner.hasUnfinishedRun };
  };
}
