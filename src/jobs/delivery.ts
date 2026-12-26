import { isOptionalText, isRecord, isText } from "~/support/guards.ts";

export type Delivered = { path: string; added?: number; removed?: number };

export type Delivery = {
  folder: string;
  changed: Delivered[];
  conflicts: string[];
  left: string[];
  branches?: string[];
  tags?: string[];
  copy?: string;
  note?: string;
};

const isCount = (value: unknown) => value === undefined || typeof value === "number";

const isDelivered = (value: unknown) =>
  isRecord(value) && isText(value.path) && isCount(value.added) && isCount(value.removed);

const areTexts = (value: unknown) => Array.isArray(value) && value.every(isText);

export function isDelivery(value: unknown): value is Delivery {
  return (
    isRecord(value) &&
    isText(value.folder) &&
    Array.isArray(value.changed) &&
    value.changed.every(isDelivered) &&
    areTexts(value.conflicts) &&
    areTexts(value.left) &&
    (value.branches === undefined || areTexts(value.branches)) &&
    (value.tags === undefined || areTexts(value.tags)) &&
    isOptionalText(value.copy) &&
    isOptionalText(value.note)
  );
}
