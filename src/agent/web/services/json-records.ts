import type { Found } from "~/agent/web/services/service.ts";
import { isRecord } from "~/support/guards.ts";
import { parsedJson } from "~/support/parsed-json.ts";

export const textOf = (value: unknown) => (typeof value === "string" ? value : undefined);

export const textsOf = (value: unknown) =>
  Array.isArray(value) ? value.filter((one) => typeof one === "string").join("\n") : "";

export function jsonRecords(
  answer: string,
  listIn: (parsed: Record<string, unknown>) => unknown,
  textIn: (record: Record<string, unknown>) => string,
  dateField?: string,
): Found[] | undefined {
  const parsed = parsedJson(answer);
  const list = isRecord(parsed) ? listIn(parsed) : undefined;
  if (!Array.isArray(list)) return undefined;
  return list.filter(isRecord).flatMap((record) => {
    const address = textOf(record.url);
    if (address === undefined) return [];
    const date = dateField === undefined ? undefined : textOf(record[dateField]);
    return { title: textOf(record.title), address, date, text: textIn(record) };
  });
}
