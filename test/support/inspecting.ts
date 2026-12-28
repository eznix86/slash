import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fauxAssistantMessage, type FauxResponseFactory } from "@earendil-works/pi-ai/providers/faux";
import { inspect } from "~/inspect/inspect.ts";
import type { InspectContext, Progress } from "~/inspect/types.ts";
import { fauxModels } from "~test/support/faux-agent.ts";
import { fakeRegistry, type Packages } from "~test/support/registry.ts";
import { scriptsNetwork } from "~test/support/scripts-network.ts";
import { textOf } from "~test/support/subagents.ts";

export const saysSafe = () => '{"verdict":"safe","finding":"nothing harmful","file":"none"}';

export async function inspecting(packages: Packages = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "slash-inspecting-")));
  const home = join(root, "home");
  const folder = join(root, "project");
  await mkdir(folder);
  const registry = fakeRegistry(packages);
  const { faux, models } = fauxModels({ id: "reader" });
  const prompts: string[] = [];
  const systems: string[] = [];
  const spent: string[] = [];
  const progress: Progress[] = [];
  let answer: (prompt: string) => string | Promise<string> = saysSafe;
  const reply: FauxResponseFactory = async ({ messages }) => {
    const said = messages.filter((message) => message.role !== "system").map((message) => textOf(message.content));
    prompts.push(said.join(""));
    systems.push(JSON.stringify(messages.filter((message) => message.role === "system")));
    return fauxAssistantMessage(await answer(said.join("")));
  };
  faux.setResponses(Array.from({ length: 100 }, () => reply));

  const context: InspectContext = {
    home,
    registry: registry.url,
    reports: registry.url,
    network: scriptsNetwork(registry.url),
    models,
    inspector: async () => ({ kind: "model", model: faux.getModel() }),
    spent: async (model) => void spent.push(model),
    progress: (one) => progress.push(one),
  };

  return {
    root,
    home,
    folder,
    registry,
    context,
    prompts,
    systems,
    spent,
    progress,
    answers: (next: typeof answer) => (answer = next),
    run: (command: string, changed: Partial<InspectContext> = {}, at = folder) =>
      inspect(command, at, { ...context, ...changed }),
    async write(files: Record<string, unknown>) {
      for (const [path, content] of Object.entries(files)) {
        await mkdir(dirname(join(folder, path)), { recursive: true });
        await Bun.write(join(folder, path), typeof content === "string" ? content : JSON.stringify(content));
      }
    },
    async logged() {
      const text = await Bun.file(join(home, "inspected.jsonl")).text();
      return text
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Record<string, string>);
    },
    async remove() {
      await registry.stop();
      await rm(root, { recursive: true, force: true });
    },
  };
}
