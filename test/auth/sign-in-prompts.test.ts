import { expect, test } from "bun:test";
import { askInTerminal } from "~/auth/sign-in-prompts.ts";
import type { Terminal } from "~/console/terminal.ts";

test("a list shown during a sign-in closes when its prompt or the sign-in is aborted", async () => {
  let listSignal: AbortSignal | undefined;
  const terminal = {
    choose: async (_title: string, _options: unknown, _initial?: string, signal?: AbortSignal) => {
      listSignal = signal;
      return "a";
    },
  } as unknown as Terminal;
  const login = new AbortController();
  const expiry = new AbortController();
  const interaction = askInTerminal(terminal, login);
  const select = { type: "select" as const, message: "Pick", options: [{ id: "a", label: "A" }] };

  await interaction.prompt({ ...select, signal: expiry.signal });
  expiry.abort();
  expect(listSignal?.aborted).toBe(true);

  await interaction.prompt(select);
  expect(listSignal?.aborted).toBe(false);
  login.abort();
  expect(listSignal?.aborted).toBe(true);
});
