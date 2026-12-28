import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { openAgent } from "~/agent/open-agent.ts";
import { conversationWith, fauxAgentOptions, fauxModels } from "~test/support/faux-agent.ts";
import { png, pngSize } from "~test/support/pictures.ts";
import { calling, handOver, isSubagent, type Request } from "~test/support/subagents.ts";

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "images-"));
});
afterEach(() => rm(directory, { recursive: true, force: true }));

const isAnswered = ({ messages }: Request) => messages.some(({ role }) => role === "toolResult");

const imagesIn = ({ messages }: Request) =>
  messages.flatMap((message) =>
    message.role === "toolResult" ? message.content.filter((block) => block.type === "image") : [],
  );

async function seen(path: string, kind?: "explore" | "worker") {
  const { faux, models } = fauxModels({ id: "model", input: ["text", "image"] });
  const found: ReturnType<typeof imagesIn> = [];
  const respond = (request: Request) => {
    found.push(...imagesIn(request));
    if (isAnswered(request)) return fauxAssistantMessage("Done.");
    return kind && !isSubagent(request) ? handOver({ kind, task: "look" }) : calling(["read", { path }]);
  };
  faux.setResponses(Array.from({ length: 6 }, () => respond));
  await using agent = await openAgent(fauxAgentOptions(directory, models), context);
  const conversation = conversationWith(agent);
  await conversation.settled(await conversation.submit({ text: "go", delivery: "prompt" }));
  await conversation.waitUntilIdle();
  return found.map(({ data }) => pngSize(Buffer.from(data, "base64")));
}

test.each([undefined, "explore", "worker"] as const)(
  "a screenshot larger than the model takes is made smaller for it, and the file stays: %s",
  async (kind) => {
    const path = join(directory, "screenshot.png");
    const original = png(3024, 1964);
    await Bun.write(path, original);
    expect(await seen(path, kind)).toEqual([{ width: 2000, height: 1299 }]);
    expect(await Bun.file(path).bytes()).toEqual(new Uint8Array(original));
  },
);

test("an image within the limits is sent as it is", async () => {
  const path = join(directory, "small.png");
  await Bun.write(path, png(300, 200));
  expect(await seen(path)).toEqual([{ width: 300, height: 200 }]);
});
