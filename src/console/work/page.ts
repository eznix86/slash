import type { Key } from "~/console/prompts/keys.ts";

export type PageSize = { columns: number; rows: number };

export type Visit = (closed: AbortSignal) => Promise<Uint8Array>;

export type Move =
  { kind: "back" } | { kind: "leave" } | { kind: "push"; page: Page } | { kind: "visit"; visit: Visit };

export type PageControls = {
  repaint: () => void;
  move: (move: Move) => void;
  size: () => PageSize;
  details: { shown: boolean };
};

export type Page = {
  lines: (size: PageSize, news?: string) => string[];
  press: (key: Key) => void;
  takesEscape?: boolean;
  closesOnDetails?: boolean;
  keepsTyped?: boolean;
  open: (controls: PageControls) => Disposable;
  redraw?: () => void;
};
