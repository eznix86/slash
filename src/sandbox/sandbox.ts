import { stat } from "node:fs/promises";
import { type Context, withAbortSignal } from "@earendil-works/chord/context";
import type { Block } from "~/sandbox/blocked-list.ts";
import { type Blocked, blockedFiles, hiddenFiles } from "~/sandbox/blocked.ts";
import { countdown } from "~/sandbox/countdown.ts";
import { type Entry, named, type OwnRules, readOwnRules } from "~/sandbox/own-rules.ts";
import { type Copy, hiddenPlaces } from "~/sandbox/hidden.ts";
import { recordsHidden } from "~/sandbox/tracked-hidden.ts";
import { placeholders } from "~/sandbox/placeholders.ts";
import { rulesFor } from "~/sandbox/rules.ts";
import type { Runtime } from "~/sandbox/runtime.ts";
import { siteRuling } from "~/sandbox/sites.ts";
import { type Ask, type Caller, grantKey, type Grants, GRANTS_OF, isYes, type Target } from "~/sandbox/types.ts";
import { messageOf } from "~/support/message-of.ts";
import type { Reply } from "~/support/question.ts";

export type SandboxOptions = {
  runtime: Runtime;
  project: string | undefined;
  slashHome: string;
  ruleFiles: readonly string[];
  copy?: Copy;
  person: () => boolean;
  isOn: () => Promise<boolean>;
  isByDefault?: () => Promise<boolean>;
  approvedFor?: (line: string) => readonly string[];
  granted: (context: Context) => Promise<string[]>;
  ask: Ask;
  warn: (message: string) => void;
  noteBlocked?: (block: Omit<Block, "task">) => Promise<boolean>;
  platform?: NodeJS.Platform;
};

type Running = {
  line: string;
  caller: Caller;
  context: Context;
  over: AbortSignal;
  once: Set<string>;
  refused: Set<string>;
  unattended: Set<string>;
  own: Extract<OwnRules, { kind: "read" }>;
  denied: Map<string, Entry>;
};

const MOST_RUNS = 4;
const OUTPUT_KEPT = 16 * 1024;

const SSH_THROUGH_THE_PROXY = `ssh() { if [ -n "$GIT_SSH_COMMAND" ]; then sh -c "$GIT_SSH_COMMAND \\"\\$@\\"" ssh "$@"; else command ssh "$@"; fi; }`;

function whyNot(reply: Reply) {
  if (reply.kind !== "refused") return reply.kind === "nobody" ? "Nobody can allow it here" : "It was not allowed";
  return reply.reason ? `The user did not allow it: ${reply.reason}` : "The user did not allow it";
}

const doing = (access: Blocked["access"]) => (access === "write" ? "writing" : "reading");

const NOTED = "It is noted for the user. Do not try again. Go on with the rest and name it in your answer";

const isOver = ({ over, context }: Running) => over.aborted || context.abortSignal?.aborted === true;

const isDirectory = async (path: string) => (await stat(path).catch(() => undefined))?.isDirectory() === true;

type Held = { answer: Promise<boolean>; waiting: Set<Running> };

export type Command<Result> = {
  line: string;
  cwd: string;
  timeout?: number;
  caller: Caller;
  context: Context;
  execute: (line: string, watch: (text: string) => void, context: Context) => Promise<Result>;
  hasFailed: (result: Result) => boolean;
  timedOut: (ran: Result) => Result;
  note: (text: string) => void;
  refused: (why: string) => Result;
};

export function createSandbox(options: SandboxOptions) {
  const { runtime, person, ask, warn, platform = process.platform } = options;
  const running = new Set<Running>();
  const held = new Map<string, Held>();
  let queue: Promise<unknown> = Promise.resolve();
  let hasWarned = false;
  const warnedOf = new Set<string>();
  const told = new Set<string>();
  let newlyBlocked = 0;

  async function noteDown(block: Omit<Block, "task">) {
    try {
      if (await options.noteBlocked?.(block)) newlyBlocked++;
    } catch (error) {
      warn(messageOf(error));
    }
  }

  function warnIgnored(entry: Entry) {
    const text = `${named(entry, "files.write")} has no effect: the sandbox always keeps it shut.`;
    if (!warnedOf.has(text)) warn(text);
    warnedOf.add(text);
  }

  async function grants(context: Context): Promise<Grants> {
    const keys = await options.granted(context);
    const listOf = (kind: Target["kind"]) => {
      const prefix = grantKey({ kind, value: "" });
      return keys.filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length));
    };
    return { sites: listOf("site"), reads: listOf("read"), writes: listOf("write") };
  }

  async function isGranted({ kind, value }: Target, context: Context) {
    if (kind === "site" && [...running].some((one) => one.once.has(value))) return true;
    return (await grants(context))[GRANTS_OF[kind]].includes(value);
  }

  async function answered(target: Target, pick: () => Running | undefined): Promise<Reply> {
    for (let one = pick(); one; one = pick()) {
      if (await isGranted(target, one.context)) return { kind: "once" };
      const holder = one.caller.now();
      const left = AbortSignal.any([one.over, holder.left]);
      const isShared = target.kind === "site" && running.size > 1;
      const shown = isShared ? { ...target, isShared } : target;
      const reply = await ask(shown, holder, one.context, left);
      const isLost = left.aborted || one.context.abortSignal?.aborted;
      if (reply.kind === "dismissed" && isLost) continue;
      return reply;
    }
    return { kind: "dismissed" };
  }

  function asked(target: Target, pick: () => Running | undefined) {
    const next = queue.then(() => answered(target, pick));
    queue = next.catch(() => {});
    return next;
  }

  const newest = () => [...running].findLast((one) => !isOver(one));

  const isWaiting = (one: Running) => [...held.values()].some(({ waiting }) => waiting.has(one));

  async function mayReach(host: string) {
    const caller = newest();
    if (!caller) return false;
    for (const { own } of [caller, ...running]) {
      const ruling = siteRuling(own, host);
      if (ruling.kind === "denied") {
        for (const one of running) one.denied.set(host, ruling.by);
        return false;
      }
    }
    if (siteRuling(caller.own, host).kind === "allowed") return true;
    if (await isGranted({ kind: "site", value: host }, caller.context)) return true;
    const known = held.get(host);
    if (known) {
      for (const one of running) known.waiting.add(one);
      return known.answer;
    }
    if (caller.refused.has(host)) return false;
    const of = running.size > 1 ? { command: "", among: running.size } : { command: caller.line };
    const block = { kind: "connect" as const, place: host, ...of };
    if (!person()) {
      caller.refused.add(host);
      caller.unattended.add(host);
      await noteDown(block);
      return false;
    }
    const waiting = new Set(running);
    const answer = asked({ kind: "site", value: host }, newest).then(async (reply) => {
      for (const one of running) (isYes(reply) ? one.once : one.refused).add(host);
      if (!isYes(reply) && reply.kind !== "dismissed") await noteDown(block);
      return isYes(reply);
    });
    held.set(host, { answer, waiting });
    return answer.finally(() => held.delete(host));
  }

  async function available() {
    const state = await runtime.start(mayReach);
    if (state.kind === "ready") return true;
    if (!hasWarned && !(await options.isByDefault?.())) {
      warn(state.say);
      hasWarned = true;
    }
    return false;
  }

  async function losing(line: string, cwd: string, own: Running["own"]) {
    if (platform !== "linux") return undefined;
    const { slashHome, project, copy } = options;
    return recordsHidden(line, cwd, hiddenPlaces({ hide: own.hide, slashHome, project, copy }));
  }

  async function run<Result>(command: Command<Result>) {
    const { line, cwd, caller, context, execute, hasFailed, note } = command;
    const found = await readOwnRules(options.ruleFiles);
    if (found.kind === "broken") return command.refused(`[sandbox: the command did not run. ${found.say}]`);
    const own = found;
    const lost = await losing(line, cwd, own);
    if (lost) {
      const why = `${named(lost.by, "files.hide")} holds files that git tracks, and git ${lost.verb} would record them as deleted`;
      return command.refused(`[sandbox: the command did not run. On Linux, ${why}. Run git yourself, with !]`);
    }
    const ended = new AbortController();
    const marks = {
      once: new Set<string>(options.approvedFor?.(line)),
      refused: new Set<string>(),
      unattended: new Set<string>(),
      denied: new Map<string, Entry>(),
    };
    const shared = { line, caller, context, own, ...marks };
    const one: Running = { ...shared, over: ended.signal };
    const extra: Record<Blocked["access"], string[]> = { read: [], write: [] };
    const tried = new Set<string>();
    const places = placeholders();
    let hasSucceeded = false;
    const said = new Set<string>();
    const say = (text: string) => note(`[sandbox: ${text}]\n`);
    const sayOnce = (text: string) => {
      if (!said.has(text)) say(text);
      said.add(text);
    };

    function sayNoted(key: string, text: string) {
      if (!told.has(key)) say(`${text}. ${NOTED}`);
      told.add(key);
    }

    function sayRefused(host: string) {
      if (shared.unattended.has(host)) sayNoted(host, `no connection to ${host}`);
      else say(`no connection to ${host} was allowed`);
    }

    async function attempt() {
      const { reads, writes } = await grants(context);
      const rules = rulesFor({
        project: options.project,
        slashHome: options.slashHome,
        platform,
        reads: [...reads, ...extra.read],
        writes: [...writes, ...extra.write],
        own,
        copy: options.copy,
      });
      for (const entry of rules.ignored) warnIgnored(entry);
      const wrapped = await runtime.wrap(`${SSH_THROUGH_THE_PROXY}\n${line}`, rules.filesystem, context.abortSignal);
      let output = "";
      const over = new AbortController();
      const live = { ...shared, over: over.signal };
      running.add(live);
      try {
        using clock = countdown(command.timeout, () => isWaiting(live));
        const ran = await execute(
          wrapped.line,
          (text) => (output = `${output}${text}`.slice(-OUTPUT_KEPT)),
          withAbortSignal(clock.signal, context),
        );
        const isLate = clock.signal.aborted && !context.abortSignal?.aborted;
        const result = isLate ? command.timedOut(ran) : ran;
        const failed = !isLate && hasFailed(result) && !context.abortSignal?.aborted;
        hasSucceeded = !isLate && !hasFailed(result);
        return { result, failed, violations: await wrapped.finish(failed), output, rules };
      } finally {
        running.delete(live);
        over.abort();
      }
    }

    async function isAllowed({ access, path, isFolder, unchecked }: Blocked) {
      const whole = isFolder || (await isDirectory(path));
      const target = { kind: access, value: path, ...(whole && { isFolder: true }) };
      if (await isGranted(target, context)) return true;
      const reply = person() ? await asked(target, () => (isOver(one) ? undefined : one)) : undefined;
      if (reply && isYes(reply)) return true;
      const found = { ...(whole && { isFolder: true }), ...(unchecked && { unchecked }) };
      if (reply?.kind !== "dismissed") await noteDown({ kind: access, place: path, command: line, ...found });
      if (reply) say(`${doing(access)} ${path} is blocked. ${whyNot(reply)}`);
      else sayNoted(`${doing(access)} ${path}`, `${doing(access)} ${path} is not allowed`);
      return false;
    }

    async function opened(blocked: Blocked[], round: number) {
      const [first] = blocked;
      if (!first) return false;
      const stays = `${doing(first.access)} ${first.path} is blocked.`;
      if (round === MOST_RUNS) {
        say(`${stays} The command ran ${round} times, so it is not asked again`);
        return false;
      }
      if (!(await isAllowed(first)) || context.abortSignal?.aborted) return false;
      tried.add(first.path);
      extra[first.access].push(first.path);
      if (platform !== "linux" || first.access === "read" || (await places.make(first))) return true;
      say(`${stays} It cannot be made here`);
      return false;
    }

    try {
      for (let round = 1; ; round++) {
        const { result, failed, violations, output, rules } = await attempt();
        for (const [host, by] of shared.denied) sayOnce(`no connection to ${host}: ${named(by, "sites.deny")}`);
        for (const host of shared.refused) sayRefused(host);
        if (!failed) return result;
        const seen = { violations, output, cwd, rules };
        for (const { path, access, by } of hiddenFiles(seen)) {
          sayOnce(`${doing(access)} ${path} is blocked: ${named(by, "files.hide")}`);
        }
        const blocked = blockedFiles(seen).filter(({ path }) => !tried.has(path));
        if (!(await opened(blocked, round))) return result;
        say("the command starts again from the beginning");
      }
    } finally {
      ended.abort();
      await places.clear(hasSucceeded);
    }
  }

  return {
    isActive: async () => (await options.isOn()) && (await available()),
    run,
    blockedCount: () => newlyBlocked,
    close: () => runtime.stop(),
  };
}

export type Sandbox = Pick<ReturnType<typeof createSandbox>, "isActive" | "run" | "close">;
