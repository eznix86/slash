import { textOf } from "~test/support/subagents.ts";

export const isNameReminder = (content: unknown) => textOf(content).startsWith("This session still has no name");
