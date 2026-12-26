import { expect, setDefaultTimeout, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { openAgent } from "~/agent/open-agent.ts";
import { undoStore } from "~/undo/history.ts";
import { applyUndo, listUndo } from "~/undo/restore.ts";
import { calling } from "~test/support/subagents.ts";
import { conversationWith, fauxAgentOptions, fauxModels } from "~test/support/faux-agent.ts";

setDefaultTimeout(20_000);

async function filesUndone(call: Parameters<typeof calling>[0], isWritten: (file: string) => boolean) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "slash-closing-")));
  const folder = join(root, "project");
  await mkdir(folder);
  const { faux, models } = fauxModels({ id: "model", contextWindow: 200_000 });
  faux.setResponses([calling(call), fauxAssistantMessage("Done.")]);
  try {
    const agent = await openAgent(
      {
        ...fauxAgentOptions(root, models, folder),
        session: join(root, "home", "project", "session"),
        homeInstructions: join(root, "AGENTS.md"),
      },
      context,
    );
    const conversation = conversationWith(agent);
    await conversation.submit({ text: "go", delivery: "prompt" });
    while (!isWritten(join(folder, "grows.txt"))) await Bun.sleep(5);
    await conversation[Symbol.asyncDispose]();

    const store = undoStore(join(root, "home", "project"));
    const offer = (await listUndo(store, folder)).offers.undo!;
    await applyUndo(store, offer, { includesChanged: false });
    return {
      found: offer.findings.map(({ change, kind }) => `${change.path} ${kind}`),
      isGone: !existsSync(join(folder, "grows.txt")),
    };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("closed while a command still writes, the run ends after the command, so all it wrote is undone", async () => {
  const command = "trap '' TERM; for _ in $(seq 1500); do echo more >> grows.txt; sleep 0.01; done";
  expect(await filesUndone(["bash", { command }], existsSync)).toEqual({ found: ["grows.txt ready"], isGone: true });
});

test("what a program in a terminal wrote is undone", async () => {
  const terminal = { action: "open", command: "echo written > grows.txt; cat" };
  expect(await filesUndone(["terminal", terminal], existsSync)).toEqual({ found: ["grows.txt ready"], isGone: true });
});
