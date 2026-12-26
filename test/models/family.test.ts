import { expect, test } from "bun:test";
import { newestOfFamily } from "~/models/family.ts";

const models = [
  "claude-haiku-4-5",
  "claude-haiku-4-5-20251001",
  "claude-haiku-5-5",
  "claude-3-5-haiku",
  "claude-opus-5-5",
  "claude-opus-5-10",
  "gpt-5.1-mini",
  "gpt-5.2-mini",
].map((id) => ({ id, provider: "direct" }));

const newest = (family: string) => newestOfFamily(models, family).map(({ id }) => id);

test("a family name gives its newest version, and a date is not a version", () => {
  expect(newest("haiku")).toEqual(["claude-haiku-5-5"]);
  expect(newest("Opus")).toEqual(["claude-opus-5-10"]);
  expect(newest("mini")).toEqual(["gpt-5.2-mini"]);
});

test("a part of a word is not a family", () => {
  expect(newest("hai")).toEqual([]);
});

test("the usual provider wins, and without one the providers that share the newest version are all named", () => {
  const routed = [...models, { id: "anthropic/claude-haiku-5.5:batch", provider: "router" }];
  const providers = (usual?: string) => newestOfFamily(routed, "haiku", usual).map(({ provider }) => provider);
  expect(providers("direct")).toEqual(["direct"]);
  expect(providers("router")).toEqual(["router"]);
  expect(providers()).toEqual(["direct", "router"]);
});
