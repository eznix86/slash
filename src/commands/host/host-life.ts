export type HostEnding = "left" | "stopped" | "abandoned";

type Phase = { kind: "awaitingStart" } | { kind: "starting" } | { kind: "live" } | { kind: "ending" };

export function createHostLife() {
  let phase: Phase = { kind: "awaitingStart" };
  const asked = Promise.withResolvers<void>();
  const over = Promise.withResolvers<HostEnding>();

  return {
    asked: asked.promise,
    over: over.promise,
    isEnding: () => phase.kind === "ending",
    start() {
      if (phase.kind !== "awaitingStart") throw new Error("This task has already started");
      phase = { kind: "starting" };
      asked.resolve();
    },
    started() {
      if (phase.kind === "starting") phase = { kind: "live" };
    },
    end(ending: HostEnding) {
      if (phase.kind === "ending") return;
      phase = { kind: "ending" };
      over.resolve(ending);
    },
  };
}
