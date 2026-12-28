import type { Usage } from "@earendil-works/pi-ai";

export type Spent = { models: Record<string, Usage>; tools: Record<string, Usage> };

export type SpendRow = { kind: "model" | "tool"; name: string; dollars: number };

export function spend({ models, tools }: Spent) {
  const rows = [...rowsOf("model", models), ...rowsOf("tool", tools)];
  const total = rows.reduce((sum, { dollars }) => sum + dollars, 0);
  return { total, rows: rows.filter(({ dollars }) => dollars > 0).sort((one, other) => other.dollars - one.dollars) };
}

function rowsOf(kind: SpendRow["kind"], totals: Record<string, Usage>): SpendRow[] {
  return Object.entries(totals).map(([name, usage]) => ({ kind, name, dollars: usage.cost.total }));
}
