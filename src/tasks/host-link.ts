import type { Link } from "~/agent/remote-conversation.ts";
import type { EntryId } from "~/agent/conversation.ts";
import { Departed } from "~/support/interrupt.ts";
import { type Connection, Ended, Refused, within } from "~/support/socket-messages.ts";
import {
  type Answers,
  askOver,
  type BecomeTask,
  type Open,
  readScreenUpdate,
  type ScreenUpdate,
  type Start,
} from "~/tasks/protocol.ts";
import { ENDED_EARLY, HostUnavailable } from "~/tasks/start-host.ts";

const ANSWER_WAIT_MS = 5000;
const LEAVE_WAIT_MS = 10_000;
const NOT_IN_TIME = "No answer in time";

export type JoinOptions = {
  intro: (line: string) => void;
  delivered?: (line: string) => void;
  warn: (warning: string) => void;
  lost: () => Error;
  unsent?: () => string;
  notSent?: (text: string) => void;
};

type Joined<Kind extends Start["kind"] | "attach"> = Extract<
  ScreenUpdate,
  { kind: Kind extends "start" ? "claimed" : "opened" }
>;

export async function joinHost<Request extends Start | { kind: "attach" }>(
  connection: Connection,
  request: Request,
  { intro, delivered = intro, warn, lost, unsent, notSent }: JoinOptions,
) {
  const joined = Promise.withResolvers<Joined<Request["kind"]>>();
  const gone = new AbortController();
  let leaving: Promise<void> | undefined;
  let departing: Promise<void> | undefined;
  let isMoved = false;

  function depart(reason: Error) {
    gone.abort(reason);
    void leave();
  }

  function leave() {
    leaving ??= within(LEAVE_WAIT_MS, connection.ask({ kind: "detach" }))
      .then(
        () => {},
        () => {},
      )
      .finally(connection.close);
    return leaving;
  }

  async function through<T>(ask: () => Promise<T>) {
    await departing;
    gone.signal.throwIfAborted();
    try {
      return await ask();
    } catch (error) {
      if (error instanceof Ended) await attached.catch(() => {});
      else if (!connection.isLost()) throw error;
      if (!gone.signal.aborted) gone.abort(lost());
      throw gone.signal.reason;
    }
  }

  async function handOver() {
    isMoved = true;
    const draft = unsent?.() ?? "";
    const { isKept } = await askOver<"yield">(connection, { kind: "yield", draft }).catch(() => ({ isKept: false }));
    if (draft && !isKept) notSent?.(draft);
    depart(new Departed("Moved to another tab"));
  }

  const attached = connection.ask(request, (body) => {
    const update = readScreenUpdate(body);
    if (update?.kind === "moved") departing = handOver();
    else if (update?.kind === "warning") warn(update.text);
    else if (update?.kind === "intro") intro(update.text);
    else if (update?.kind === "delivered") delivered(update.text);
    else if (update?.kind === "preparing") {
      clearTimeout(late);
      intro(update.text);
    } else if (update) joined.resolve(update as Joined<Request["kind"]>);
  });
  function ended() {
    if (!leaving && !isMoved && !gone.signal.aborted) gone.abort(lost());
  }
  attached.then(ended, (error: unknown) => {
    const isUnavailable = connection.isLost() || error instanceof Refused;
    joined.reject(isUnavailable && request.kind === "start" ? new HostUnavailable(ENDED_EARLY) : error);
    ended();
  });

  const link: Link = {
    call: (call) => through(() => connection.ask({ kind: "call", call })),
    watch: (watch, update, of) => through(() => connection.ask({ kind: "watch", watch, of }, update)),
    unwatch: (watch) => through(() => connection.ask({ kind: "unwatch", watch })),
  };

  const late = setTimeout(() => {
    const isStarting = request.kind === "start";
    joined.reject(isStarting ? new HostUnavailable(NOT_IN_TIME) : new Error(NOT_IN_TIME));
  }, ANSWER_WAIT_MS);

  try {
    return {
      first: await joined.promise.finally(() => clearTimeout(late)),
      link,
      gone: gone.signal,
      leave,
      depart,
      sawEnd: (through: EntryId) =>
        within(ANSWER_WAIT_MS, connection.ask({ kind: "seen", through })).then(
          () => {},
          () => {},
        ),
      abandon: () => void connection.ask({ kind: "abandon" }).catch(() => {}),
      open: (opening: Omit<Open, "kind">) => through(() => askOver<"open">(connection, { kind: "open", ...opening })),
      close: () => through(() => askOver<"close">(connection, { kind: "close" })),
      background(leavingWith: Omit<BecomeTask, "kind">, line: (task: Answers["background"]) => string) {
        const asked = askOver<"background">(connection, { kind: "background", ...leavingWith });
        const departed = asked.then((became) => {
          depart(new Departed(line(became)));
          return became;
        });
        departing = departed.then(
          () => {},
          () => {},
        );
        return departed;
      },
    };
  } catch (error) {
    leaving = Promise.resolve();
    connection.close();
    throw error;
  }
}

export type HostLink = Awaited<ReturnType<typeof joinHost>>;
