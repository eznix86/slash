import { expect, test } from "bun:test";
import { remoteConversation } from "~/agent/remote-conversation.ts";

test("a card that cannot be read is left out and the other figures stay", async () => {
  const link = {
    call: async () => ({ cost: 0.5, changed: { count: "many" } }),
    watch: async () => {},
    unwatch: async () => {},
  };

  const remote = remoteConversation({ session: "one", link, close: async () => {} });

  expect(await remote.figures()).toEqual({ cost: 0.5 });
});
