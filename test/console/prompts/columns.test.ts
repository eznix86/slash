import { expect, test } from "bun:test";
import { SETTINGS } from "~/config/setting-table.ts";
import { providerOptions } from "~/auth/choose-provider.ts";
import { deletableListPrompt } from "~/console/prompts/deletable-list.ts";
import { emptyInput } from "~/console/prompts/input.ts";
import { createList, matching, type Option, renderList } from "~/console/prompts/list.ts";
import { settingsPrompt, type SettingRow } from "~/console/prompts/settings-list.ts";
import { createPalette } from "~/console/rendering/palette.ts";
import type { Catalog } from "~/models/catalog.ts";
import { modelOptions } from "~/models/model-options.ts";

const plain = createPalette({ NO_COLOR: "1" });

const offered = (providerName: string, modelId: string, name: string) => ({
  key: `${providerName.toLowerCase()}/${modelId}`,
  name,
  providerName,
  choice: { provider: providerName.toLowerCase(), modelId },
});

const models: Option[] = modelOptions([
  offered("Alpha", "opus", "Opus"),
  offered("Alpha", "haiku-1", "Haiku"),
  offered("Alpha", "haiku-2", "Haiku"),
  offered("Beta", "long", "A model with a long name"),
  ...Array.from({ length: 20 }, (_, at) => offered("Alpha", `m${at}`, `M${at}`)),
]).map((option, at) => ({ ...option, tag: at === 0 ? "current" : undefined }));

const listed = (typed: string, columns: number, rows = 24, selected = 0) =>
  renderList("Default model", models, { filter: { ...emptyInput, before: typed }, selected }, columns, plain, rows);

test("the name, the detail and the status of every row stand in the same columns, wherever the list is", () => {
  const [top, further] = [listed("", 80), listed("", 80, 24, 15)];
  const detailAt = (lines: string[]) =>
    new Set(lines.flatMap((line) => (line.includes("Alpha") ? [line.indexOf("Alpha")] : [])));
  expect(detailAt(further)).toEqual(detailAt(top));
  expect(detailAt(top).size).toBe(1);
  expect(top).toContain(`› ${"Opus".padEnd(24)}   ${"Alpha".padEnd(15)}   current`);
});

test("the id shows only where two rows would look the same, and the filter finds it everywhere", () => {
  const lines = listed("", 80);
  expect(lines.filter((line) => line.includes("Alpha · haiku-"))).toHaveLength(2);
  expect(lines.join("\n")).not.toContain("opus");
  const found = (typed: string) =>
    matching(models, { ...createList(models), filter: { ...emptyInput, before: typed } });
  expect(found("alpha/opus").map((one) => one.label)).toEqual(["Opus"]);
  expect(found("beta").map((one) => one.label)).toEqual(["A model with a long name"]);
});

test.each([24, 12])("in %i rows the filter shows only while typed, and no row moves", (rows) => {
  for (const columns of [80, 30]) {
    const [empty, typed] = [listed("", columns, rows), listed("a", columns, rows)];
    const first = (lines: string[]) => lines.findIndex((line) => line.startsWith("›"));
    expect(empty.some((line) => line.startsWith("Filter:"))).toBe(false);
    expect(typed).toContain("Filter: a");
    expect(first(typed)).toBe(first(empty));
  }
});

test("at 30 columns every model keeps its provider and its status", () => {
  const lines = listed("", 30);
  expect(lines.every((line) => Bun.stringWidth(line) <= 30)).toBe(true);
  expect(lines.find((line) => line.startsWith("›"))).toMatch(/^› Opus +Alpha +current$/);
  expect(lines.filter((line) => /^[ ›] M\d+ +Alpha$/.test(line)).length).toBeGreaterThan(3);
});

const many: Option[] = modelOptions([
  offered("Alpha", "opus", "Opus"),
  offered("Beta", "endless", `A name ${"that goes on ".repeat(8)}`.trim()),
  offered("Beta", "one", "A family of models, number one"),
  offered("Beta", "two", "A family of models, number two"),
]);
const among = (typed: string, selected = 0) =>
  renderList("Models", many, { filter: { ...emptyInput, before: typed }, selected }, 60, plain, 24);

test("one very long name does not take the provider from the others, and is whole while selected", () => {
  const [top, atLong] = [among(""), among("", 1)];
  expect(top.find((line) => line.startsWith("›"))).toMatch(/^› Opus +Alpha$/);
  const under = atLong.filter((line) => line.startsWith("    ")).map((line) => line.trim());
  expect(under.join(" ")).toStartWith(many[1]!.label);
});

test("the filter gives the room to the names that it finds", () => {
  expect(among("family")).toContain("› A family of models, number one   Beta");
});

test("a row asks in the column of the detail", () => {
  const options = [
    { value: "a", label: "slow site", hint: "just now", keepsHint: true },
    { value: "b", label: "contact page", hint: "1 h ago", keepsHint: true },
  ];
  const remove = () => ({ options: [], note: "" });
  const prompt = deletableListPrompt({ title: "Sessions", options, rows: () => 24, remove }, plain);
  prompt.press({ name: "delete" });
  expect(prompt.lines(80)).toContain(`› ${"slow site".padEnd(12)}   press x again to delete`);
});

test("a provider shows its id only when it is not the name in other letters", async () => {
  const named = (id: string, name: string) => ({ provider: { id, name }, connected: false });
  const providers = async () => [named("openai-codex", "OpenAI Codex"), named("vertex", "Google Vertex")];
  const options = await providerOptions({ providers } as unknown as Catalog);
  expect(options.map((one) => one.hint)).toEqual([undefined, "vertex"]);
});

const settings: SettingRow[] = ["General", "Models", "Safety"].flatMap((group) =>
  Array.from({ length: 5 }, (_, at) => ({
    kind: "switch" as const,
    name: `${group}${at}`,
    text: `${group} ${at}`,
    value: "off",
    group,
  })),
);

function screen(height: number) {
  const source = { rows: () => settings, problem: () => undefined, toggle() {} };
  const prompt = settingsPrompt(source, "General0", plain, () => height);
  const down = () => void prompt.press({ name: "down" });
  return { lines: (columns: number) => prompt.lines(columns), down };
}

test("settings stand in groups with a blank line between, and the arrows pass the headings", () => {
  for (const columns of [80, 30]) {
    const shown = screen(40);
    expect(shown.lines(columns).join("\n")).toContain("General 4  off\n\nModels\n  Models 0");
    for (let at = 0; at < 5; at++) shown.down();
    expect(shown.lines(columns)).toContain("› Models 0   off");
  }
});

test("in 12 rows the heading of the selected setting stays on screen", () => {
  for (const columns of [80, 30]) {
    const shown = screen(12);
    for (let at = 0; at < settings.length - 1; at++) {
      shown.down();
      const lines = shown.lines(columns);
      const selected = lines.findIndex((line) => line.startsWith("›"));
      const group = lines[selected]!.slice(2).split(" ")[0]!;
      expect(lines.slice(0, selected)).toContain(group);
      expect(lines.length).toBeLessThanOrEqual(12);
    }
  }
});

test("a row with nothing after its name does not push the detail of the others away", () => {
  const options = [
    { value: "a", label: "web1", hint: "alpha" },
    { value: "add", label: "Add a machine" },
  ];
  const lines = renderList("Machines", options, createList(options), 80, plain, 24);
  expect(lines).toContain("› web1   alpha");
  expect(lines).toContain("  Add a machine");
});

test.each([80, 30])("at %i columns two rows with one name are told apart, and the height stays", (columns) => {
  const long = modelOptions([
    offered("OpenRouter", `vendor/${"long-".repeat(12)}one`, "Same"),
    offered("OpenRouter", `vendor/${"long-".repeat(12)}two`, "Same"),
  ]);
  for (const options of [models.slice(1, 3), long]) {
    const at = (selected: number) =>
      renderList("Default model", options, { filter: emptyInput, selected }, columns, plain, 24);
    const [first, second] = [at(0), at(1)];
    const id = (lines: string[]) => lines.join("").replaceAll(" ", "");
    for (const [lines, option] of [
      [first, options[0]!],
      [second, options[1]!],
    ] as const) {
      expect(id(lines)).toContain(option.hint!.replaceAll(" ", ""));
    }
    expect(second).toHaveLength(first.length);
  }
});

test("a row without a detail is not cut when it asks", () => {
  const options = [
    { value: "a", label: "web1", hint: "alpha", keepsHint: true },
    { value: "add", label: "Add a machine", cannotDelete: "not a machine" },
  ];
  const remove = () => ({ options: [], note: "" });
  const prompt = deletableListPrompt({ title: "Machines", options, rows: () => 24, remove }, plain);
  prompt.press({ name: "down" });
  prompt.press({ name: "delete" });
  expect(prompt.lines(80).find((line) => line.startsWith("›"))).toBe("› Add a machine   not a machine");
});

test("at 30 columns a setting value that does not fit stands under its name, whole", () => {
  const rows: SettingRow[] = [
    { kind: "choice", name: "judge", text: "Cost limit per answer", value: "Claude Haiku 5.5 · OpenRouter" },
    { kind: "switch", name: "chat", text: "Chat", value: "off" },
  ];
  const source = { rows: () => rows, problem: () => undefined, toggle() {} };
  const lines = settingsPrompt(source, "judge", plain, () => 24).lines(30);
  expect(lines.slice(2, 5)).toEqual(["› Cost limit per answer", "    Claude Haiku 5.5 ·", "    OpenRouter"]);
  expect(lines[5]).toBe(`  ${"Chat".padEnd(21)}  off`);
});

test.each([80, 30])("at %i columns the explanation of every setting is shown whole", (columns) => {
  for (const { note, text } of Object.values(SETTINGS)) {
    const row = { kind: "choice", name: "only", text, value: "off", note } as const;
    const source = { rows: () => [row], problem: () => undefined, toggle: () => {} };
    const lines = settingsPrompt(source, "only", plain, () => 24).lines(columns);
    expect(lines.every((line) => Bun.stringWidth(line) <= columns)).toBe(true);
    expect(lines.join(" ").replace(/\s+/g, " ")).toContain(note);
  }
});
