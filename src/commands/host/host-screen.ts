import type { Peer } from "~/support/socket-messages.ts";
import type { ScreenUpdate } from "~/tasks/protocol.ts";

const KEPT_WARNINGS = 5;

type Opening = Extract<ScreenUpdate, { kind: "claimed" }> | Omit<Extract<ScreenUpdate, { kind: "opened" }>, "warnings">;

type Send = (update: ScreenUpdate) => Promise<void>;

export function createHostScreen(onLeave: (isExpected: boolean) => void) {
  const warnings: string[] = [];
  let attached: { peer: Peer; send: Send; released: PromiseWithResolvers<void>; isLeaving: boolean } | undefined;

  function release(peer = attached?.peer) {
    if (!attached || attached.peer !== peer) return;
    const { released, isLeaving } = attached;
    attached = undefined;
    released.resolve();
    onLeave(isLeaving);
  }

  return {
    release,
    dismiss() {
      if (!attached) return;
      attached.isLeaving = true;
      void attached.send({ kind: "moved" });
      release();
    },
    isTaken: () => attached !== undefined,
    isWatched: () => attached !== undefined && !attached.isLeaving,
    leaving() {
      if (attached) attached.isLeaving = true;
    },
    stayed() {
      if (attached) attached.isLeaving = false;
    },
    holds: (peer: Peer) => attached?.peer === peer,
    tell: (update: ScreenUpdate) => void attached?.send(update),
    warn(text: string) {
      warnings.push(text);
      if (warnings.length > KEPT_WARNINGS) warnings.shift();
      void attached?.send({ kind: "warning", text });
    },
    take(peer: Peer, send: Send, opening: Opening) {
      const released = Promise.withResolvers<void>();
      attached = { peer, send, released, isLeaving: false };
      void send(opening.kind === "opened" ? { ...opening, warnings: [...warnings] } : opening);
      void peer.closed.then(() => release(peer));
      return released.promise;
    },
  };
}

export type HostScreen = ReturnType<typeof createHostScreen>;
