export const RAN_ENTRY = "slash.ran";

export type RanEnd = { kind: "exited"; code: number } | { kind: "signalled"; signal: string } | { kind: "stopped" };

export type Ran = { id: string; command: string; end: RanEnd; milliseconds: number; output: string };

export function shellLineIn(message: string) {
  const [, line] = /^!(.*)$/.exec(message.trim()) ?? [];
  return line?.trim();
}

export const asTyped = (command: string) => `! ${command}`;

export const ranInData = (data: unknown) => (data as { ran: Ran }).ran;

export function shownEnd(end: RanEnd) {
  switch (end.kind) {
    case "exited":
      return `exit ${end.code}`;
    case "signalled":
      return `signal ${end.signal}`;
    case "stopped":
      return "stopped";
    default:
      return end satisfies never;
  }
}
