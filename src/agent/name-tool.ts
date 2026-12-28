import { defineExtension, defineTool, section } from "@earendil-works/pi-durable";
import { obj, str } from "@earendil-works/pi-schema";
import { NAME_SESSION_TOOL } from "~/console/components/tool-words.ts";
import { messageOf } from "~/support/message-of.ts";

export type SessionName = {
  load: () => string | undefined;
  save: (text: string) => Promise<string | undefined>;
};

const DESCRIPTION =
  "Names this session in the user's list of sessions. While the session has no name, call it before your answer, " +
  "with your first other tool call if there is one, never in the same message as your final answer. " +
  "Skip it only for a greeting or a small question that one line answers. Give 2 to 6 words in the user's language that say what the session is " +
  "about, without secrets. Later, call it again only when the user asks for a name or the subject has clearly " +
  "changed. A name that the user asked for stays until they ask for another. Do not mention it in your answer.";

const INSTRUCTIONS =
  `A new session has no name. At the first message that is more than a greeting or a small question, call ` +
  `${NAME_SESSION_TOOL} before your answer, with your first other step if there is one, also when you only answer. ` +
  "Never call it in the same message as your final answer. Do it once per session. When a session began " +
  "with a greeting or a small question, name it as soon as it has a subject, also in a background task.";

export function nameTools(sessionName: SessionName) {
  const tool = defineTool({
    name: NAME_SESSION_TOOL,
    description: DESCRIPTION,
    parameters: obj({ name: str({ description: "The name" }) }),
    replay: "safe",
    async execute({ name }) {
      const saved = await sessionName.save(name).catch((error: unknown) => {
        throw new Error(`The name was not saved: ${messageOf(error)}`);
      });
      if (!saved) throw new Error("The name is empty. Give 2 to 6 words.");
      return { output: [{ type: "text", text: `This session is named: ${saved}` }], details: { title: saved } };
    },
  });
  return defineExtension({
    name: "session-name",
    sections: [section("session-name", () => INSTRUCTIONS, { tag: false })],
    tools: [tool],
  });
}
