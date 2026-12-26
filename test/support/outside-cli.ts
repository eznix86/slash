import { createTerminal } from "~/console/terminal.ts";
import { hostile, loginUrl } from "~test/support/hostile.ts";

const terminal = createTerminal();
if (process.env.ASK === "list") {
  await terminal.choose(hostile("title"), [
    { value: "one", label: hostile("label"), hint: hostile("hint"), tag: hostile("tag") },
  ]);
} else if (process.env.ASK === "text") {
  await terminal.ask(hostile("question"), { placeholder: hostile("holder") });
} else {
  terminal.intro(hostile("intro"));
  terminal.note(hostile("note"));
  terminal.warn(hostile("warn"));
  terminal.print([hostile("print"), loginUrl, "first\n\tsecond"]);
  terminal.tool({ id: "1", name: hostile("name"), args: { command: hostile("running") }, state: "running" });
  terminal.tool({ id: "1", name: hostile("name"), args: {}, state: "failed", reason: hostile("reason") });
  terminal.fail(hostile("fail"));
}
