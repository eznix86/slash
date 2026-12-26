import type { AuthEvent, AuthInteraction, AuthPrompt } from "@earendil-works/pi-ai";
import { Interrupted } from "~/support/interrupt.ts";
import type { Terminal } from "~/console/terminal.ts";

export function askInTerminal(terminal: Terminal, login: AbortController): AuthInteraction {
  async function show(prompt: AuthPrompt, signal: AbortSignal): Promise<string> {
    const { message } = prompt;
    switch (prompt.type) {
      case "select":
        if (prompt.options.some((option) => option.id === "copy_code")) return "copy_code";
        return terminal.choose(
          message,
          prompt.options.map(({ id, label, description }) => ({ value: id, label, hint: description })),
          prompt.default,
          signal,
        );
      case "secret":
        return terminal.ask(message, { isSecret: true, signal });
      case "text":
      case "manual_code":
        return terminal.ask(message, { placeholder: prompt.placeholder, signal });
    }
  }

  return {
    signal: login.signal,
    async prompt(prompt) {
      const signal = prompt.signal ? AbortSignal.any([prompt.signal, login.signal]) : login.signal;
      try {
        const answer = await show(prompt, signal);
        signal.throwIfAborted();
        return answer;
      } catch (error) {
        if (error instanceof Interrupted) login.abort(error);
        throw error;
      }
    },
    notify: (event) => announce(event, terminal),
  };
}

function announce(event: AuthEvent, terminal: Terminal) {
  switch (event.type) {
    case "info":
      terminal.print([event.message, ...(event.links ?? []).map((link) => `${link.label ?? "See"}: ${link.url}`)]);
      break;
    case "auth_url":
      terminal.print([event.instructions ?? "Approve access at this address:", event.url]);
      break;
    case "device_code":
      terminal.print([`Open ${event.verificationUri} and enter the code ${event.userCode}`]);
      break;
    case "progress":
      terminal.note(event.message);
      break;
    default:
      event satisfies never;
  }
}
