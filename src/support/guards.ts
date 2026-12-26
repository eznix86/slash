export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export const isText = (value: unknown): value is string => typeof value === "string";

export const isOptionalText = (value: unknown): value is string | undefined => value === undefined || isText(value);

export const isNumber = (value: unknown): value is number => typeof value === "number";

export const isOptionalNumber = (value: unknown): value is number | undefined => value === undefined || isNumber(value);
