import type { Conversation, ViewWatch } from "~/agent/conversation.ts";

type Served = { watch?: ViewWatch; stopped: PromiseWithResolvers<void> };

export function serveWatches(conversation: Conversation) {
  const watches = new Map<number, Served>();

  async function stop(id: number) {
    const served = watches.get(id);
    watches.delete(id);
    await served?.watch?.stop();
    served?.stopped.resolve();
  }

  return {
    async serve(id: number, send: (body: unknown) => Promise<void>, of?: number) {
      const served: Served = { stopped: Promise.withResolvers() };
      watches.set(id, served);
      const watch = await conversation.watch(of);
      if (watches.get(id) !== served) return watch.stop();
      served.watch = watch;
      await send({ value: watch.value, clock: watch.clock, contextWindow: watch.contextWindow });
      watch.start((ops) => send({ ops }));
      await served.stopped.promise;
    },
    stop,
    async stopAll() {
      await Promise.all([...watches.keys()].map(stop));
    },
  };
}
