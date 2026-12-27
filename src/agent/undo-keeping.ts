import { dirname } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { hook, ToolTask } from "@earendil-works/pi-durable";
import { eachChange } from "~/agent/changes.ts";
import { type ConversationStatus, isQuiet } from "~/agent/jobs/status.ts";
import { noteUndone } from "~/agent/undo-note.ts";
import type { Clock } from "~/support/clock.ts";
import { messageOf } from "~/support/message-of.ts";
import { undoStore } from "~/undo/history.ts";
import { createRecorder } from "~/undo/recorder.ts";
import type { Live } from "~/agent/live.ts";

const PROGRAM_STARTED = "started by the program";
const CHANGING = ["write", "edit", "bash", "terminal"];
export const CARD_WAIT_MS = 1000;

async function unlessLate<T>(work: Promise<T>, clock: Clock) {
  const late = Promise.withResolvers<undefined>();
  using _limit = clock.after(CARD_WAIT_MS, () => late.resolve(undefined));
  return await Promise.race([work, late.promise]);
}

export type UndoOptions = Pick<Live, "root"> & {
  session: string;
  folder: string;
  isGlobal: boolean;
  warn: (message: string) => void;
  clock: Clock;
  env: (cwd: string | undefined) => ExecutionEnv;
  jobs: () => { status(after: string | undefined, context_: typeof context): Promise<ConversationStatus> };
};

export function keepForUndo({ session, folder, isGlobal, warn, clock, env, root, jobs }: UndoOptions) {
  const store = undoStore(dirname(session));
  const recorder = createRecorder({ store, folder, session, isGlobal, warn });
  let isWatching = false;

  async function endWhenQuiet() {
    await root().waitForIdle(context);
    await eachChange(
      (...[after]) => jobs().status(after, context),
      (status) => (isQuiet(status, "leftOut") ? "stop" : undefined),
    );
    isWatching = false;
    await recorder.end();
  }

  function watch() {
    if (isWatching) return;
    isWatching = true;
    void endWhenQuiet().catch(() => void (isWatching = false));
  }

  return {
    hooks: [
      hook(ToolTask, {
        async beforeTool(call, api, toolContext) {
          const { path, machine } = call.arguments as { path?: unknown; machine?: unknown };
          if (!CHANGING.includes(call.name) || machine !== undefined) return undefined;
          let file: string | undefined;
          if (typeof path === "string") {
            const { cwd } = await api.agent(toolContext);
            const resolved = await env(cwd).absolutePath(path, toolContext);
            if (resolved.ok) file = resolved.value;
          }
          const changing = recorder.beforeChange(PROGRAM_STARTED, file, `${api.conversationId}:${call.id}`);
          watch();
          await changing;
          return undefined;
        },
        async afterTool(call, _result, api) {
          recorder.afterChange(`${api.conversationId}:${call.id}`);
          return undefined;
        },
      }),
    ],
    working: (key: string) => recorder.working(key),
    async beforePrompt(title: string) {
      await noteUndone(root(), store, session).catch((error: unknown) => warn(messageOf(error)));
      void recorder.begin(title);
    },
    afterPrompt: watch,
    forget: () => recorder.forget(),
    resumed: () => recorder.resumed(),
    async changes() {
      if (!recorder.isDirty()) return undefined;
      const status = await jobs().status(undefined, context);
      return isQuiet(status, "leftOut") ? unlessLate(recorder.take(), clock) : undefined;
    },
    end: () => recorder.end(),
  };
}

export const noUndo = () =>
  ({
    hooks: [],
    working: async () => () => {},
    beforePrompt: async () => {},
    afterPrompt: () => {},
    forget: () => {},
    resumed: () => {},
    changes: async () => undefined,
    end: async () => {},
  }) satisfies ReturnType<typeof keepForUndo>;
