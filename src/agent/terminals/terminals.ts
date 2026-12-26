import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import { type Conversation, defineDoc, type Harness, type ToolExecutionApi, type Tx } from "@earendil-works/pi-durable";
import { jobsOf, type Stopper } from "~/agent/jobs/jobs.ts";
import { quietNotice } from "~/agent/jobs/notices.ts";
import type { JobInfo } from "~/agent/jobs/status.ts";
import { createSession, type Session } from "~/agent/terminals/session.ts";
import type { Checked } from "~/agent/terminals/typing.ts";
import type { VisitFrame, VisitStep } from "~/agent/terminals/visit.ts";
import type { ScreenSize } from "~/console/rendering/virtual-screen.ts";
import { clean } from "~/console/rendering/clean.ts";
import { cut } from "~/console/rendering/cut.ts";
import { flatten } from "~/console/rendering/one-line.ts";
import { messageOf } from "~/support/message-of.ts";
import { oneAtATime } from "~/support/one-at-a-time.ts";

const NAMES = ["t1", "t2", "t3"];
const LONGEST_TITLE = 50;

export type Held = {
  job: number;
  name: string;
  title: string;
  startedAt: number;
  session: Session;
};

type Kept = { open: { job: number; name: string; title: string }[] };

const TerminalsDoc = defineDoc<Kept>({
  kind: "slash.terminals",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ open: [] }),
  checkpointWhen: () => true,
});

export type TerminalsOptions = {
  harness: () => Harness;
  root: () => Conversation;
  changed: () => void;
  warn: (message: string) => void;
};

export type Opening = { command?: string; size: ScreenSize; cwd: string };

const isRunning = ({ session }: Held) => session.state().kind === "running";

const infoOf = ({ job, name, title, startedAt }: Held): JobInfo => ({
  id: job,
  kind: "terminal",
  title: `${name} · ${title}`,
  startedAt,
  isEndless: true,
});

export function createTerminals({ harness, root, changed, warn }: TerminalsOptions) {
  const held = new Map<string, Held>();
  const opening = oneAtATime();
  const checked = new Map<number, Checked>();
  let isClosing = false;

  function refuseWhenClosing() {
    if (isClosing) throw new Error("The terminals are closing");
  }

  const running = () => [...held.values()].filter(isRunning);
  const numbered = (job: number) => [...held.values()].find((one) => one.job === job);

  async function forget(tx: Tx, names: string[]) {
    const kept = await tx.doc(TerminalsDoc, root().id);
    kept.open = kept.open.filter((one) => !names.includes(one.name));
  }

  async function tell(tx: Tx, line: string, text: string) {
    await root().admit(tx, quietNotice({ lines: [`● ${line}`], text }));
  }

  function userTyped(name: string, title: string) {
    const text = `The user typed in your terminal ${name} (${title}). Read it to see its screen now.`;
    void harness()
      .commit((tx) => tell(tx, `You typed in ${name}`, text), BACKGROUND_CONTEXT)
      .catch((error: unknown) => warn(messageOf(error)));
  }

  function get(name: string) {
    const found = held.get(name);
    if (!found) {
      const open = [...held.keys()].join(", ") || "none";
      throw new Error(`No terminal ${name}: it is closed or gone. Open terminals: ${open}`);
    }
    return found;
  }

  function freeName() {
    const open = running();
    if (open.length >= NAMES.length) {
      throw new Error(`${NAMES.length} terminals are open already: ${NAMES.join(", ")}. Close one first.`);
    }
    return NAMES.find((name) => !held.has(name)) ?? NAMES.find((name) => !isRunning(held.get(name)!))!;
  }

  async function openNow({ command, size, cwd }: Opening, api: ToolExecutionApi, context: Context) {
    refuseWhenClosing();
    const name = freeName();
    const title = command === undefined ? "shell" : cut(flatten(clean(command)), LONGEST_TITLE);
    const session = createSession({
      name,
      line: command,
      cwd,
      size,
      ended: changed,
      userTyped: () => userTyped(name, title),
    });
    try {
      const opened = await api.commit(async (tx) => {
        const job = (await jobsOf(tx, api.conversationId)).next++;
        await forget(tx, [name]);
        (await tx.doc(TerminalsDoc, root().id)).open.push({ job, name, title });
        const one = { job, name, title, startedAt: api.now(), session };
        held.set(name, one);
        return one;
      }, context);
      refuseWhenClosing();
      changed();
      return opened;
    } catch (error) {
      await session.end();
      throw error;
    }
  }

  return {
    get,
    infos: () => running().map(infoOf),
    find: (name: string) => held.get(name),
    noteChecked(task: number, found: Checked) {
      if (!checked.has(task)) checked.set(task, found);
    },
    takeChecked(task: number) {
      const found = checked.get(task);
      checked.delete(task);
      return found;
    },
    open(wanted: Opening, api: ToolExecutionApi, context: Context) {
      return opening(() => openNow(wanted, api, context));
    },
    async close(name: string, api: ToolExecutionApi, context: Context) {
      const closing = get(name);
      await closing.session.free(context.abortSignal);
      const wasRunning = isRunning(closing);
      await closing.session.end();
      held.delete(name);
      await api.commit((tx) => forget(tx, [name]), context);
      changed();
      return { closed: closing, wasRunning };
    },
    async stop(by: Stopper, job: number | undefined, context: Context) {
      const stopped = running().filter((one) => job === undefined || one.job === job);
      const infos = stopped.map(infoOf);
      await Promise.all(stopped.map((one) => one.session.end()));
      if (by === "user" && job !== undefined) {
        for (const { name, title } of stopped) {
          held.delete(name);
          await harness().commit(async (tx) => {
            await forget(tx, [name]);
            await tell(tx, `You closed ${name}`, `The user closed your terminal ${name} (${title}).`);
          }, context);
        }
      }
      changed();
      return infos;
    },
    screenOf(job: number) {
      return numbered(job)?.session.screen.lines().join("\n");
    },
    async visit(job: number, step: VisitStep): Promise<VisitFrame> {
      const found = numbered(job);
      if (found) return found.session.visit(step);
      if (step.kind === "enter") throw new Error("This terminal is closed");
      return { kind: "closed" };
    },
    async tellGone(context: Context) {
      await harness().commit(async (tx) => {
        const gone = (await tx.doc(TerminalsDoc, root().id)).open.filter((one) => held.get(one.name)?.job !== one.job);
        if (gone.length === 0) return;
        const named = gone.map(({ name, title }) => `${name} (${title})`).join(", ");
        const text = `Your terminals ${named} are gone: their programs were ended. Open a new one if you need it.`;
        const names = gone.map((one) => one.name);
        await tell(tx, `Terminals gone: ${names.join(", ")}`, text);
        await forget(tx, names);
      }, context);
    },
    async [Symbol.asyncDispose]() {
      isClosing = true;
      await Promise.all(running().map((one) => one.session.end()));
      held.clear();
    },
  };
}

export type Terminals = ReturnType<typeof createTerminals>;
