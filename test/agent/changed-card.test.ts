import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { fauxAssistantMessage, type FauxResponseStep } from "@earendil-works/pi-ai/providers/faux";
import type { Conversation } from "~/agent/conversation.ts";
import { openAgent } from "~/agent/open-agent.ts";
import { hostedConversation } from "~/commands/host/hosted-conversation.ts";
import { undoStore, openHistory } from "~/undo/history.ts";
import type { Clock } from "~/support/clock.ts";
import { lateForCard, patientForCard } from "~test/support/card-clock.ts";
import { calling } from "~test/support/subagents.ts";
import { conversationWith, fauxAgentOptions, fauxModels } from "~test/support/faux-agent.ts";

setDefaultTimeout(20_000);

let root: string;
let folder: string;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "slash-card-")));
  folder = join(root, "project");
  await mkdir(folder);
});
afterEach(() => rm(root, { recursive: true, force: true }));

const writing = calling(["bash", { command: "echo new > made.txt" }]);
const done = fauxAssistantMessage("Done.");

const opened = (...responses: FauxResponseStep[]) => openedWith(patientForCard(), responses);

async function openedWith(clock: Clock, responses: FauxResponseStep[]) {
  const { faux, models } = fauxModels({ id: "model", contextWindow: 200_000 });
  faux.setResponses(responses);
  const agent = await openAgent(
    {
      ...fauxAgentOptions(root, models, folder),
      session: join(root, "home", "project", "session"),
      homeInstructions: join(root, "AGENTS.md"),
      clock,
    },
    context,
  );
  return conversationWith(agent);
}

const history = () => openHistory(undoStore(join(root, "home", "project")));

async function ask(conversation: Conversation, text: string) {
  await conversation.settled(await conversation.submit({ text, delivery: "prompt" }));
  await conversation.waitUntilIdle();
}

test("the figures carry the card, and figures read without it leave it for later", async () => {
  await using conversation = await opened(writing, done);
  await conversation.markFigures();
  await ask(conversation, "go");

  expect((await conversation.figures({ card: false })).changed).toBeUndefined();
  expect((await conversation.figures()).changed?.count).toBe(1);
});

test("a late record gives no card and does not hold the end of the turn", async () => {
  const waiting = "echo new > made.txt; while [ ! -f ../go ]; do sleep 0.01; done";
  await using conversation = await openedWith(lateForCard, [calling(["bash", { command: waiting }]), done]);
  await conversation.markFigures();
  await conversation.submit({ text: "go", delivery: "prompt" });
  while (!existsSync(join(folder, "made.txt"))) await Bun.sleep(5);
  const held = await history().lock();
  await Bun.write(join(root, "go"), "");
  await conversation.waitUntilIdle();

  const figures = await conversation.figures();
  held[Symbol.dispose]();

  expect(figures.changed).toBeUndefined();
});

test("a turn after a resume has no card", async () => {
  await using conversation = await opened(writing, done);
  await conversation.markFigures();
  await conversation.resume();
  await ask(conversation, "go");

  expect((await conversation.figures()).changed).toBeUndefined();
});

test("a run that a host starts from idle does not show the card of the run before", async () => {
  await using local = await opened(writing, done, done);
  const thinking = { levels: [] };
  const hosted = hostedConversation(local, { measures: "turns", thinking, onIdle() {} });
  await hosted.conversation.markFigures();
  await ask(hosted.conversation, "go");
  while (hosted.isBusy() || (await history().read()).runs.length === 0) await Bun.sleep(5);

  await ask(hosted.conversation, "scheduled");

  expect((await hosted.conversation.figures()).changed).toBeUndefined();
});
