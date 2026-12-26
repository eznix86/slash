import { openChannel } from "~/machines/channel.ts";
import { type Lease, noAnswerWithin } from "~/machines/connections.ts";

const BOOTSTRAP = `exec /bin/sh -c 'printf %s "$0"; IFS= read -r n && eval "$(dd bs=1 count="$n" 2>/dev/null)"'`;
const WAIT_FOR_THE_STOP_MS = 3000;

export type Stop = { kind: "aborted"; mayStillRun: boolean } | { kind: "timedOut"; mayStillRun: boolean };

export type Ran =
  | { kind: "ended"; exitCode: number; leftProcesses: boolean }
  | { kind: "noFolder" }
  | { kind: "unsent"; stderr: string }
  | { kind: "lost" }
  | Stop;

export const NO_FOLDER = "nofolder";
export const LEFT_PROCESSES = "left";
export const WHILE_STOPPING = "stopping";
export const GROUP_KILLED = "killed";
export const SURVIVORS = "survived";

const ofTheWatcher = (report: string) => report === GROUP_KILLED || report === SURVIVORS;

const isGone = (report: string) =>
  report === GROUP_KILLED || (!ofTheWatcher(report) && !report.split(" ").includes(WHILE_STOPPING));

function ended(report: string): Ran {
  if (report === NO_FOLDER) return { kind: "noFolder" };
  const [code, ...notes] = report.split(" ");
  return { kind: "ended", exitCode: Number(code), leftProcesses: notes.includes(LEFT_PROCESSES) };
}

type SessionOptions = {
  script: (mark: string) => string;
  data?: Uint8Array;
  stopsByEndingStdin?: boolean;
  signal: AbortSignal | undefined;
  timeoutMs?: number;
  onBytes: (bytes: Uint8Array) => void;
};

export async function runSession(lease: Lease, options: SessionOptions): Promise<Ran> {
  const { script, data, stopsByEndingStdin, signal, timeoutMs, onBytes } = options;
  if (signal?.aborted) return { kind: "aborted", mayStillRun: false };
  const mark = `slash-${crypto.randomUUID()}`;
  const child = Bun.spawn(lease.command(`${BOOTSTRAP} ${mark}`), {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    detached: true,
  });
  const channel = openChannel(child, mark, onBytes);
  let stopped: Stop["kind"] | undefined;
  let forced: Timer | undefined;
  let isSent = false;
  let isSilent = false;

  function stop(why: Stop["kind"]) {
    if (stopped) return;
    stopped = why;
    if (!isSent || !stopsByEndingStdin) return channel.cancel();
    void Promise.resolve(child.stdin.end()).catch(() => {});
    forced = setTimeout(channel.cancel, WAIT_FOR_THE_STOP_MS);
  }

  async function send() {
    isSent = true;
    const text = script(mark);
    child.stdin.write(`${Buffer.byteLength(text)}\n${text}`);
    if (data) child.stdin.write(data);
    await (stopsByEndingStdin ? child.stdin.flush() : child.stdin.end());
  }

  const onAbort = () => stop("aborted");
  signal?.addEventListener("abort", onAbort, { once: true });
  const timer = timeoutMs === undefined ? undefined : setTimeout(() => stop("timedOut"), timeoutMs);
  const unanswered = setTimeout(() => {
    isSilent = true;
    channel.cancel();
  }, lease.readyWithinMs);

  try {
    const isReady = await channel.ready;
    clearTimeout(unanswered);
    if (isReady && !stopped) await send().catch(() => {});
    const report = await channel.report;
    const whole = report !== undefined && !stopped && (await channel.wholeOutput()) ? report : undefined;
    if (whole !== undefined) channel.cancel();
    await channel.closed();
    if (stopped) {
      const mayStillRun = isSent && !channel.reports().some(isGone);
      if (mayStillRun && stopsByEndingStdin) lease.discard();
      return { kind: stopped, mayStillRun };
    }
    if (whole !== undefined && !ofTheWatcher(whole)) return ended(whole);
    lease.discard();
    if (isSent) return { kind: "lost" };
    const stderr = isSilent ? `its shell ${noAnswerWithin(lease.readyWithinMs)}` : channel.stderr();
    return { kind: "unsent", stderr };
  } finally {
    clearTimeout(timer);
    clearTimeout(forced);
    clearTimeout(unanswered);
    signal?.removeEventListener("abort", onAbort);
    channel.cancel();
  }
}
