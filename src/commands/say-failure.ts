import type { Terminal } from "~/console/terminal.ts";
import { describeFailure, Interrupted } from "~/support/interrupt.ts";

export function sayFailure(terminal: Terminal, error: unknown) {
  if (!(error instanceof Interrupted)) terminal.fail(describeFailure(error));
}
