import { expect, spyOn, test } from "bun:test";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { App } from "~/app.ts";
import { claimInHost } from "~/commands/host/hosted-claim.ts";
import { describePlace } from "~/sessions/place.ts";
import { serveMessages } from "~/support/socket-messages.ts";
import { PROTOCOL_VERSION, readRequest } from "~/tasks/protocol.ts";

const MODEL = { provider: "faux", modelId: "small" };

function fakeHost(path: string, session: string) {
  const left = Promise.withResolvers<void>();
  return serveMessages({
    path,
    version: PROTOCOL_VERSION,
    read: readRequest,
    async handle({ kind }, update) {
      if (kind === "start") {
        await update({ kind: "claimed", session, becomesCurrent: false });
        await left.promise;
      }
      if (kind === "detach") left.resolve();
      return kind === "open" ? { hasUnfinishedRun: false, thinking: { levels: [] } } : {};
    },
  });
}

test("a run in a host of its own is timed by the screen", async () => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "claim-")));
  await using cleaning = new AsyncDisposableStack();
  cleaning.defer(() => rm(directory, { recursive: true, force: true }));
  using _spawning = spyOn(Bun, "spawn").mockImplementation(((command: string[]) => {
    const server = fakeHost(command.at(-1)!, join(directory, "sessions", "1"));
    cleaning.defer(async () => void (await server.close()));
    return { exitCode: null, signalCode: null, unref() {}, kill() {} };
  }) as unknown as typeof Bun.spawn);
  const useThinking = () => ({ async [Symbol.asyncDispose]() {} });
  const app = {
    home: { directory },
    terminal: { intro() {}, warn() {}, isInteractive: false, useThinking },
    catalog: { connectedIds: async () => new Set([MODEL.provider]) },
    settings: { savedModel: async () => MODEL },
  } as unknown as App;
  const place = await describePlace("folder", directory, app.home);
  const session = { kind: "new" } as const;

  await using claim = await claimInHost(app, place, session, { measures: "turns" });
  const opened = await claim.open({ place: "folder", session }, { announce: false });
  await opened.conversation[Symbol.asyncDispose]();

  expect(opened).toMatchObject({ kind: "hosted", model: MODEL, timedBy: "screen" });
});
