import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { createModels } from "@earendil-works/pi-ai/models";
import { AssistantEntry, createRegistry, Harness, ToolResultEntry, UserEntry } from "@earendil-works/pi-durable";
import { openNodeJsonlStorage } from "@earendil-works/pi-durable/storage/jsonl/node";
import { join } from "node:path";
import { folderName } from "~/sessions/folder.ts";
import { RAN_ENTRY } from "~/support/user-command.ts";
import type { createProject } from "~test/support/project.ts";

type Project = Awaited<ReturnType<typeof createProject>>;

type Made = { kind: string; data?: object; message: object };

export async function sessionOf(project: Project) {
  const [id] = await project.sessions();
  return join(project.home, folderName(project.folder), id!);
}

async function append(project: Project, entries: Made[]) {
  const storage = await openNodeJsonlStorage(await sessionOf(project), context);
  const harness = await Harness.open(storage, { models: createModels(), registry: createRegistry() }, context);
  const root = await harness.root(context);
  for (const { kind, data, message } of entries) {
    const entry = { kind, model: [message], ...(data && { data }) };
    await root.submit({ type: "write", entry: entry as never }, context);
  }
  await harness.close(context);
}

export function addExchanges(project: Project, exchanges: { sent: string; answer: string; stopReason?: "aborted" }[]) {
  return append(
    project,
    exchanges.flatMap(({ sent, answer, stopReason }) => [
      { kind: UserEntry.kind, message: { role: "user", content: sent, timestamp: Date.now() } },
      { kind: AssistantEntry.kind, message: fauxAssistantMessage(answer, { stopReason }) },
    ]),
  );
}

export function addCommandsOfYours(project: Project, commands: string[]) {
  return append(
    project,
    commands.map((command) => {
      const ran = { id: crypto.randomUUID(), command, output: "", milliseconds: 1, end: { kind: "exited", code: 0 } };
      const message = { role: "user", content: command, timestamp: Date.now() };
      return { kind: RAN_ENTRY, data: { ran }, message };
    }),
  );
}

export function addBrokenResult(project: Project) {
  const content = [{ type: "text", text: "broken" }];
  const message = { role: "toolResult", toolCallId: "1", toolName: "bash", content, isError: false, timestamp: 1 };
  return append(project, [{ kind: ToolResultEntry.kind, message }]);
}
