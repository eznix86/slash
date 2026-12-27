import { expect, test } from "bun:test";
import { join } from "node:path";

const source = join(import.meta.dir, "..", "..", "src");

async function filesLike(pattern: string) {
  const files = await Array.fromAsync(new Bun.Glob(pattern).scan(source));
  if (files.length === 0) throw new Error(`${pattern} matches no file`);
  return files;
}

async function importing(specifier: RegExp, ...patterns: string[]) {
  const found: string[] = [];
  for (const file of (await Promise.all(patterns.map(filesLike))).flat()) {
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
  const drawing = ["agent/run.ts", "agent/steered-run.ts", "agent/transcript/*.ts"];
  expect(await importing(behind, ...drawing)).toEqual([]);
  expect(await importing(behind, "commands/**/*.ts")).toEqual(["commands/run/prepare-agent.ts"]);
});
