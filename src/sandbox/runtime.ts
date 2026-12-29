import { randomUUID } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import type { SandboxRuntimeConfig } from "@anthropic-ai/sandbox-runtime";
import { rulesFor, type Rules } from "~/sandbox/rules.ts";

type MayReach = (host: string) => Promise<boolean>;

export type State = { kind: "ready" } | { kind: "missing"; say: string };

export type Runtime = {
  start: (mayReach: MayReach) => Promise<State>;
  wrap: (
    line: string,
    filesystem: Rules["filesystem"],
    signal: AbortSignal | undefined,
  ) => Promise<{ line: string; finish: (failed: boolean) => Promise<string[]> }>;
  stop: () => Promise<void>;
  hasFailed?: () => boolean;
};

const SHELL = "/bin/bash";
const SIGNALS = ["SIGINT", "SIGTERM"] as const;
const OF_THE_RUNTIME = "cleanupHandler";
const LATE_VIOLATION_MS = 400;
const READY_WITHIN_MS = 3000;
const PROBE = "/slash-sandbox-probe";
const INSTALL = "Install bubblewrap, socat and ripgrep, for example: apt install bubblewrap socat ripgrep";

const loaded = () => import("@anthropic-ai/sandbox-runtime");

const literal = (paths: readonly string[]) => paths.map((path) => ({ path, literal: true as const }));

function entriesFor({ patterns, ...paths }: Rules["filesystem"], bridges: readonly (string | undefined)[]) {
  const denyRead = paths.denyRead.filter((path) => !bridges.includes(path));
  return {
    denyRead: [...literal(denyRead), ...patterns.denyRead],
    allowRead: [...literal(paths.allowRead), ...patterns.allowRead],
    allowWrite: literal(paths.allowWrite),
    denyWrite: [...literal(paths.denyWrite), ...patterns.denyWrite],
  };
}

async function keepingSignals(initialize: () => Promise<void>) {
  const before = SIGNALS.map((signal) => [signal, process.listeners(signal)] as const);
  try {
    await initialize();
  } finally {
    for (const [signal, known] of before) {
      const added = process.listeners(signal).filter((listener) => !known.includes(listener));
      for (const listener of added.filter(({ name }) => name === OF_THE_RUNTIME)) process.off(signal, listener);
    }
  }
}

function missing(why: string): State {
  const tail = "Commands run without it and are asked about as before.";
  return { kind: "missing", say: `The sandbox is on but cannot run: ${why}. ${tail}` };
}

async function violationsOf(line: string, within: number) {
  const { SandboxManager } = await loaded();
  const files = () =>
    SandboxManager.getSandboxViolationStore()
      .getViolationsForCommand(line)
      .map((one) => one.line)
      .filter((one) => / file-(write|read)/.test(one));
  const until = performance.now() + within;
  while (files().length === 0 && performance.now() < until) await Bun.sleep(20);
  return files();
}

const wrap: Runtime["wrap"] = async (line, filesystem, signal) => {
  const { SandboxManager } = await loaded();
  const commandId = randomUUID();
  const bridges = [SandboxManager.getLinuxHttpSocketPath(), SandboxManager.getLinuxSocksSocketPath()];
  const confined = entriesFor(filesystem, bridges);
  const wrapped = await SandboxManager.wrapWithSandbox(line, SHELL, { filesystem: confined }, signal, { commandId });
  return {
    line: wrapped,
    async finish(failed) {
      const found = failed && process.platform === "darwin" ? await violationsOf(commandId, LATE_VIOLATION_MS) : [];
      SandboxManager.cleanupAfterCommand();
      return found;
    },
  };
};

async function tried(line: string, filesystem: Rules["filesystem"]) {
  const wrapped = await wrap(line, filesystem, undefined);
  const child = Bun.spawn([SHELL, "-c", wrapped.line], { stdout: "ignore", stderr: "pipe" });
  const [error, code] = await Promise.all([new Response(child.stderr).text(), child.exited]);
  const seen = await wrapped.finish(true);
  return { error: error.trim().split("\n")[0]!, code, seen };
}

async function probe(): Promise<State> {
  const { filesystem } = rulesFor({ project: undefined, slashHome: "/nonexistent" });
  const started = await tried("true", filesystem);
  if (started.code !== 0) return missing(started.error || `it ended with code ${started.code}`);
  if (process.platform !== "darwin") return { kind: "ready" };
  const until = performance.now() + READY_WITHIN_MS;
  for (;;) {
    const refused = await tried(`: > ${PROBE}`, filesystem);
    if (refused.seen.length > 0 || performance.now() > until) return { kind: "ready" };
  }
}

async function initialize(): Promise<State> {
  const { SandboxManager } = await loaded();
  const { errors } = SandboxManager.checkDependencies();
  if (errors.length > 0) {
    return missing(`${errors.join(", ")}${process.platform === "linux" ? `. ${INSTALL}` : ""}`);
  }
  const sock = [process.env.SSH_AUTH_SOCK].find((path) => path && existsSync(path));
  const config: SandboxRuntimeConfig = {
    network: {
      allowedDomains: [],
      deniedDomains: [],
      ...(process.platform === "linux"
        ? { allowAllUnixSockets: true }
        : { allowLocalBinding: true, allowUnixSockets: sock ? [...new Set([sock, realpathSync(sock)])] : [] }),
    },
    filesystem: { denyRead: [], allowWrite: [], denyWrite: [] },
  };
  await keepingSignals(() =>
    SandboxManager.initialize(config, ({ host }) => mayReach(host), process.platform === "darwin"),
  );
  return probe();
}

const refusesAll: MayReach = async () => false;

let mayReach = refusesAll;
let shared: Promise<State> | undefined;
let holders = 0;
let ending: Promise<unknown> = Promise.resolve();

function join() {
  holders++;
  shared ??= ending
    .then(initialize)
    .catch((error: unknown) => missing(error instanceof Error ? error.message : "it failed"));
  return shared;
}

async function leave() {
  if (--holders > 0) return;
  shared = undefined;
  mayReach = refusesAll;
  const reset = loaded().then(({ SandboxManager }) => SandboxManager.reset());
  ending = reset.catch(() => {});
  await reset;
}

export async function startFailure() {
  const state = await join();
  await leave();
  return state.kind === "missing" ? state.say : undefined;
}

export function systemRuntime(): Runtime {
  let started: Promise<State> | undefined;
  let hasFailed = false;

  return {
    async start(reach) {
      mayReach = reach;
      started ??= join();
      const state = await started;
      hasFailed = state.kind === "missing";
      return state;
    },
    wrap,
    async stop() {
      if (!started) return;
      await started;
      started = undefined;
      await leave();
    },
    hasFailed: () => hasFailed,
  };
}
