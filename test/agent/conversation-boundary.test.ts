import { expect, test } from "bun:test";
import { join } from "node:path";

const source = join(import.meta.dir, "..", "..", "src");

async function importing(specifier: RegExp, files: string) {
  const found: string[] = [];
  for await (const file of new Bun.Glob(files).scan(source)) {
    if (specifier.test(await Bun.file(join(source, file)).text())) found.push(file);
  }
  return found.sort();
}

test("no file outside src/agent imports pi-durable", async () => {
  const durable = /(from|import\()\s*"@earendil-works\/pi-durable/;
  expect((await importing(durable, "**/*.{ts,tsx}")).filter((file) => !file.startsWith("agent/"))).toEqual([]);
  expect(await importing(durable, "agent/*.ts")).not.toEqual([]);
});

test("the files that draw a run reach the agent only through a conversation", async () => {
  const behind = /"~\/agent\/(open-agent|local-conversation)\.ts"/;
  expect(await importing(behind, "agent/{run,steered-run,transcript}.ts")).toEqual([]);
  expect(await importing(behind, "commands/**/*.ts")).toEqual(["commands/run/prepare-agent.ts"]);
});
