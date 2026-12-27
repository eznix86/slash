import { hasCode } from "~/support/files.ts";
import { interruptRun } from "~/support/interrupt.ts";

export const CLOSED_PIPE_EXIT = 141;

let isClosed = false;

export function endQuietlyOnClosedPipe(...streams: NodeJS.WriteStream[]) {
  for (const stream of streams) stream.on("error", onFailedWrite);
}

export const isPipeClosed = () => isClosed;

function onFailedWrite(error: Error) {
  if (!hasCode(error, "EPIPE")) throw error;
  if (isClosed) return;
  isClosed = true;
  process.once("exit", () => (process.exitCode = CLOSED_PIPE_EXIT));
  interruptRun();
}
