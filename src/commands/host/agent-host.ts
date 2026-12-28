import { rmSync } from "node:fs";
import { performCall } from "~/agent/conversation-calls.ts";
import { partialAnswer } from "~/agent/partial-answer.ts";
import type { AppOptions } from "~/app.ts";
import type { Doing } from "~/commands/host/host-job.ts";
import { createHostLife } from "~/commands/host/host-life.ts";
import { createHostRun } from "~/commands/host/host-run.ts";
import { createHostScreen } from "~/commands/host/host-screen.ts";
import { Ended, type Peer, serveMessages, within } from "~/support/socket-messages.ts";
import { type BecomeTask, PROTOCOL_VERSION, readRequest, type Request, SERVED_TO_OLDER } from "~/tasks/protocol.ts";
import { holdSocket } from "~/tasks/store.ts";

const START_WAIT_MS = 10_000;

const BUSY_WITH = {
  preparing: "preparing its copy of the project",
  delivering: "delivering its changes",
} satisfies Record<Doing, string>;

const REFUSED_WHILE_ENDING: readonly Request["kind"][] = [
  "open",
  "background",
  "attach",
  "call",
  "watch",
  "removeSchedule",
];

export async function agentHost(options: AppOptions, socket: string) {
  using _socket = holdSocket(socket);
  const life = createHostLife();
  const finished = Promise.withResolvers<void>();
  const stop = () => life.end("stopped");
  const screen = createHostScreen((isSendingAway) => {
    if (life.isEnding()) return;
    if (run.task() !== undefined) return lookAfter();
    if (isSendingAway) return;
    if (!run.isBusy()) return life.end("abandoned");
    sendAway({ kind: "background", draft: "" }).then(lookAfter, () => life.end("abandoned"));
  });
  const run = createHostRun({
    options,
    screen,
    socket,
    onIdle: () => endWhenLeft(),
    onBroken: () => life.end("left"),
  });

  function endWhenLeft() {
    const isIdle = !run.isBusy() && !run.isScheduled();
    if (run.task() !== undefined && !screen.isTaken() && isIdle) life.end("left");
  }

  function lookAfter() {
    run.stopWatches();
    run.sayAsking();
    run.sayWaiting();
    run.compactWhileWaiting();
    endWhenLeft();
  }

  async function sendAway(request: BecomeTask) {
    const task = await run.background(request);
    process.on("SIGTERM", stop);
    return task;
  }

  function held(peer: Peer) {
    if (!screen.holds(peer)) throw new Error("This screen has not opened the task");
    return run;
  }

  function stayOn() {
    screen.stayed();
    if (screen.isTaken()) return;
    if (run.task() === undefined) life.end("abandoned");
    else lookAfter();
  }

  async function move(takesDraft: boolean) {
    let kept = "";
    if (!life.isEnding()) {
      const isTask = run.task() !== undefined;
      const { jobs, schedules } = await run.work();
      const goesOn = isTask || run.isBusy() || jobs.length + schedules.length > 0;
      const draft = await screen.dismiss({ keeps: goesOn || takesDraft });
      if (!goesOn) {
        kept = draft;
        life.end("left");
      } else if (!isTask) await sendAway({ kind: "background", draft });
      else if (draft) run.keepDraft(draft);
    }
    if (!life.isEnding()) return { task: run.task() };
    await finished.promise;
    return { draft: kept };
  }

  async function answer(request: Request, update: (body: unknown) => Promise<void>, peer: Peer) {
    if (life.isEnding() && REFUSED_WHILE_ENDING.includes(request.kind)) {
      const task = run.task();
      throw new Ended(`${task === undefined ? "The run" : `Task ${task}`} has ended`);
    }
    switch (request.kind) {
      case "start": {
        life.start();
        try {
          const claimed = await run.claim(request);
          life.started();
          await screen.take(peer, update, claimed);
          return {};
        } catch (error) {
          setImmediate(() => life.end("left"));
          throw error;
        }
      }
      case "open":
        return held(peer).open(request);
      case "close":
        await held(peer).close();
        return {};
      case "background": {
        held(peer);
        screen.leaving();
        try {
          const became = await sendAway(request);
          if (!screen.isTaken()) lookAfter();
          return { ...became, title: run.title(became.task), notifies: await run.notifies() };
        } catch (error) {
          stayOn();
          throw error;
        }
      }
      case "ping":
        if (run.task() === undefined) {
          if (run.isAsking()) return { state: "waiting", asking: true };
          return run.isRunning() ? { state: "running" } : {};
        }
        return {
          state: run.isBusy() && !run.isAsking() ? "running" : "waiting",
          asking: run.isAsking(),
          ...(await run.work()),
        };
      case "move":
        return move(request.takesDraft);
      case "yield":
        return screen.yielded(peer, request.draft);
      case "output":
        return { text: await run.conversation().jobOutput(request.job) };
      case "stopJob":
        await run.conversation().stopJobs("user", request.job);
        return {};
      case "removeSchedule":
        await run.conversation().removeSchedule(request.id);
        return {};
      case "partial":
        return { answer: run.isRunning() ? await partialAnswer(run.conversation()) : undefined };
      case "stop":
        if (run.task() !== undefined) stop();
        return {};
      case "attach": {
        const task = run.task();
        if (task === undefined) throw new Error("This task has not started yet");
        const refuseIfTaken = () => {
          if (screen.isTaken()) throw new Error(`Task ${task} is open on another screen`);
        };
        refuseIfTaken();
        const doing = run.doing();
        if (doing) {
          await update({ kind: "preparing", text: `Task ${task} is ${BUSY_WITH[doing]}` });
          await run.ready();
          if (life.isEnding()) throw new Ended(`Task ${task} has ended`);
          refuseIfTaken();
        }
        await screen.take(peer, update, run.opening());
        return {};
      }
      case "seen":
        if (screen.holds(peer)) run.seen(request.through);
        return {};
      case "detach":
        if (!screen.holds(peer)) return {};
        if (run.task() === undefined) {
          life.end("left");
          await finished.promise;
        }
        screen.release(peer);
        return {};
      case "abandon":
        if (screen.holds(peer) && run.task() === undefined) life.end("abandoned");
        return {};
      case "call":
        return performCall(held(peer).conversation(), request.call);
      case "watch":
        await held(peer).watches().serve(request.watch, update, request.of);
        return {};
      case "unwatch":
        await held(peer).watches().stop(request.watch);
        return {};
      default:
        return request satisfies never;
    }
  }

  const server = serveMessages({
    path: socket,
    version: PROTOCOL_VERSION,
    older: SERVED_TO_OLDER,
    read: readRequest,
    handle: answer,
  });
  within(START_WAIT_MS, life.asked).catch(() => life.end("abandoned"));
  const ending = await life.over;
  if (ending === "abandoned") exitNow(socket);
  try {
    await run.finish(ending);
  } catch {
    exitNow(socket);
  }
  finished.resolve();
  screen.release();
  await server.close();
}

function exitNow(socket: string): never {
  rmSync(socket, { force: true });
  rmSync(`${socket}.lock`, { force: true });
  process.exit(0);
}
