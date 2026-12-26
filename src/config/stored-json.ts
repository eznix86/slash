import { shownPath } from "~/config/home.ts";
import { readIfPresent } from "~/support/files.ts";
import { parsedJson } from "~/support/parsed-json.ts";

type Expected<T> = { isValid: (value: unknown) => value is T; remedy: string };

export async function readStoredJson<T>(path: string, { isValid, remedy }: Expected<T>): Promise<T | undefined> {
  const text = await readIfPresent(path);
  if (text === undefined) return undefined;
  const value = parsedJson(text);
  if (isValid(value)) return value;
  throw new Error(`${shownPath(path)} is damaged. ${remedy}`);
}
