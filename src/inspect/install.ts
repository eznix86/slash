import type { LocalPackage } from "~/inspect/local-binary.ts";

export type Manager = "npm" | "bun" | "pnpm" | "yarn";

export type Named = { scope: string; url: string };

export type NpmInstall = {
  kind: "npm";
  manager: Manager;
  action: "locked" | "install" | "add" | "update" | "run";
  specs: string[];
  folder: string;
  workspaces: string[];
  isGlobal: boolean;
  registries?: Named[];
  local?: LocalPackage;
};

export type ScriptInstall = {
  kind: "script";
  from:
    { kind: "file"; path: string; cwd: string } | { kind: "project"; path: string } | { kind: "address"; url: string };
};

export type Install =
  NpmInstall | ScriptInstall | { kind: "refused"; name: string; finding: string } | { kind: "unknown"; tool: string };
