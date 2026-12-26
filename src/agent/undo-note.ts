import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import type { Conversation } from "@earendil-works/pi-durable";
import type { Note } from "~/undo/history.ts";
import { takeNotes } from "~/undo/notes.ts";

const KIND = "app.undo";
const MOST_NAMES = 20;

export async function noteUndone(conversation: Conversation, store: string, session: string) {
  for (const note of await takeNotes(store, session)) {
    const message = { role: "user" as const, content: noteText(note), timestamp: Date.now() };
    await conversation.submit({ type: "write", entry: { kind: KIND, model: [message] } }, context);
  }
}

function noteText({ kind, files }: Note) {
  const more = files.length - MOST_NAMES;
  const names = `${files.slice(0, MOST_NAMES).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
  return `${happened(kind, names)} This note is from the program, not from the user.`;
}

function happened(kind: Note["kind"], names: string) {
  switch (kind) {
    case "undone":
      return `The user undid your changes to these files: ${names}. They are back as they were before that run, so do not rely on what you wrote there.`;
    case "restored":
      return `The user took an undo back. These files hold your changes again: ${names}.`;
    default:
      return kind satisfies never;
  }
}
