import { expect, test } from "bun:test";
import { envApiKeyAuth, InMemoryCredentialStore } from "@earendil-works/pi-ai";
import { fauxProvider } from "@earendil-works/pi-ai/providers/faux";
import { openCatalog } from "~/models/catalog.ts";
import { judgeRows } from "~/auth/choose-judge.ts";
import type { ListedJudge } from "~/models/judge-models.ts";
import { withClassifier } from "~test/support/judge.ts";

function provider(id: string, name: string, models: string[]) {
  const faux = fauxProvider({ provider: id, models: models.map((model) => ({ id: model, name: model })) });
  return { ...faux.provider, name, auth: { apiKey: envApiKeyAuth(name, []) } };
}

const providers = [
  withClassifier(provider("own", "Own", ["cheap", "huge-opus", "quick"])),
  provider("unlisted", "Unlisted", ["claude-haiku-5-5", "claude-opus"]),
  withClassifier(provider("sorter", "Sorter", [])),
  provider("local", "Local", ["plain"]),
  withClassifier(provider("absent", "Absent", [])),
  provider("remote", "Remote", ["tiny"]),
];

const classifier = (id: string) =>
  ({ provider: id, modelId: "judge", listedAs: "judge", kind: "classifier", tested: true }) as const;

const chat = (id: string, modelId: string) => ({ provider: id, modelId, kind: "chat", tested: false }) as const;

const judgeTable: ListedJudge[] = [
  { ...classifier("own"), shortName: "Own judge" },
  { ...chat("own", "quick"), shortName: "Quick" },
  { ...chat("own", "withdrawn"), shortName: "Withdrawn" },
  { ...chat("own", "cheap"), shortName: "Cheap" },
  { ...classifier("sorter"), shortName: "Sorter judge" },
  { ...classifier("absent"), shortName: "Absent judge" },
  { ...chat("remote", "tiny"), shortName: "Tiny" },
];

const recommending = (...ids: string[]): ListedJudge[] =>
  judgeTable.map((row) => (ids.includes(row.provider) ? { ...row, recommended: true } : row));

async function rows(connected: string[], from: string, table = judgeTable) {
  const credentials = new InMemoryCredentialStore();
  for (const id of connected) await credentials.modify(id, async () => ({ type: "api_key", key: "made-up" }));
  const offeredJudges = [
    { provider: "absent", needs: "key" },
    { provider: "remote", needs: "login" },
  ] as const;
  const source = { catalog: openCatalog(providers, credentials), judgeTable: table, offeredJudges };
  const found = await judgeRows(source, from);
  return found.map(({ label, hint }) => (hint ? `${label}: ${hint}` : label));
}

test("the chat's provider comes first, then other providers, classifiers ahead, then those to connect", async () => {
  expect(await rows(["unlisted", "own", "sorter"], "own")).toEqual([
    "Own judge: tested · the provider of your chat",
    "Quick: through Own",
    "Cheap: through Own",
    "Sorter judge: tested · through Sorter",
    "claude-haiku-5-5: through Unlisted",
    "Absent judge: tested · through Absent, needs a key",
    "Tiny: through Remote, needs a login",
    "Always ask me: no model checks",
    "Another model…",
  ]);
});

test("a provider without a row in the table gives its small model as the first row", async () => {
  const [first, second] = await rows(["unlisted"], "unlisted");
  expect(first).toBe("claude-haiku-5-5: the provider of your chat");
  expect(second).toStartWith("Absent judge");
});

test("without a judge of the chat provider, to always ask is the first row", async () => {
  expect(await rows(["local"], "local")).toEqual([
    "Always ask me: no model checks",
    "Absent judge: tested · through Absent, needs a key",
    "Tiny: through Remote, needs a login",
    "Another model…",
  ]);
});

test("a recommended judge that can be used is first, once, the first listed one winning", async () => {
  const table = recommending("sorter", "own");
  const found = await rows(["own", "sorter"], "own", table);
  expect(found[0]).toBe("Own judge: recommended · made for this");
  expect(found.join()).not.toContain("Sorter judge");

  const [first] = await rows(["unlisted", "sorter"], "unlisted", table);
  expect(first).toBe("Sorter judge: recommended · made for this · through Sorter");
});

test("a recommended judge to connect comes directly below the judge of the chat's provider", async () => {
  expect((await rows(["own"], "own", recommending("absent"))).slice(0, 3)).toEqual([
    "Own judge: tested · the provider of your chat",
    "Absent judge: recommended · needs a Absent key",
    "Quick: through Own",
  ]);
});

test("with a local chat, a recommended judge is first when connected, and second when it needs a key", async () => {
  const table = recommending("absent");
  const [first] = await rows(["local", "absent"], "local", table);
  expect(first).toBe("Absent judge: recommended · made for this · through Absent");
  expect((await rows(["local"], "local", table)).slice(0, 2)).toEqual([
    "Always ask me: no model checks",
    "Absent judge: recommended · needs a Absent key",
  ]);
});
