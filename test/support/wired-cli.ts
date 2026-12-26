import { plugin } from "bun";

const EXPORTED = "export function localConversation(";

plugin({
  name: "conversation over a wire",
  setup(build) {
    build.onLoad({ filter: /src\/agent\/local-conversation\.ts$/ }, async ({ path }) => {
      const source = await Bun.file(path).text();
      if (!source.includes(EXPORTED)) throw new Error(`${path} does not export localConversation`);
      const wrapped = [
        source.replace(EXPORTED, "function directConversation("),
        'import { overWire } from "~test/support/wired-conversation.ts";',
        'import { overSocket } from "~test/support/socket-conversation.ts";',
        "const wire = process.env.WIRE === 'socket' ? overSocket : overWire;",
        "export const localConversation = wire(directConversation);",
      ];
      return { contents: wrapped.join("\n"), loader: "ts" };
    });
  },
});

await import("~test/support/faux-cli.ts");
