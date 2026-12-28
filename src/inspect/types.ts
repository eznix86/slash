import type { Api, Model, Models, Usage } from "@earendil-works/pi-ai";
import type { Network } from "~/agent/web/network.ts";
import type { InspectorChoice } from "~/models/inspect-models.ts";

export type Verdict = "safe" | "unsafe" | "unsure";

export type Read = "model" | "quick" | "person";

export type Fingerprint = { key: string; print: string };

export type Finding = { name: string; finding: string; file: string; candidate?: Fingerprint };

export type Copy = { path: string; sha256: string };

export type Checked = {
  count: number;
  read: number;
  unread: number;
  isReportMissing: boolean;
  checked?: Copy;
  asRead?: Copy;
  fresh: number;
  readNow: number;
  by?: string;
};

export type Inspection =
  | { kind: "nothing" }
  | ({ kind: "safe" } & Checked)
  | ({ kind: "unsafe" | "unsure"; findings: Finding[] } & Checked)
  | { kind: "unknown"; tool: string };

export type Progress = { done: number; total: number };

export type Limits = {
  isBare: boolean;
  hiddenBy: (path: string) => string | undefined;
  siteBar: (host: string) => Promise<string | undefined>;
  deniedBy: (host: string) => string | undefined;
};

export type InspectContext = {
  limits?: Limits;
  network?: Network;
  home: string;
  inspector: () => Promise<InspectorChoice>;
  models: Pick<Models, "completeSimple">;
  spent: (model: string, usage: Usage) => Promise<void>;
  registry?: string;
  reports?: string;
  now?: () => number;
  signal?: AbortSignal;
  progress?: (progress: Progress) => void;
  withinMs?: number;
  room?: number;
  scanWithinMs?: number;
  only?: ReadonlySet<string>;
};

export type Services = {
  limits: Limits;
  network: Network;
  registry: string;
  reports: string;
  now: number;
  signal: AbortSignal;
  scanWithinMs?: number;
};

export type InspectingModel = Model<Api>;

export type Subject = {
  kind: "npm package" | "install script or recipe";
  name: string;
  folder: string;
  isOwn?: boolean;
  notRead?: string[];
  before?: string;
  published?: number;
  created?: number;
};

export type Candidate = {
  name: string;
  key: string;
  print: string;
  isAsked: boolean;
  wasHere: boolean;
  copy?: () => Promise<Copy>;
  public?: { name: string; version: string };
  fetch: (into: string) => Promise<Subject>;
};

export type Gathered = { candidates: Candidate[]; refused: Finding[] };

export class Refusal extends Error {
  override name = "Refusal";
}
