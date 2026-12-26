import { shownPath } from "~/config/home.ts";
import type { Memory, MemoryFile } from "~/memory/store.ts";
import { messageOf } from "~/support/message-of.ts";

const PREAMBLE =
  "Memory: notes kept from earlier sessions. Where they disagree, the user's message wins, then AGENTS.md, then " +
  "memory. A note can be old: check a file or command that it names before you rely on it.";

const framed = (notes: string) => notes.replace(/<(\/?memory)/gi, "&lt;$1");

export async function keptMemoryNote(memory: Memory, warn: (message: string) => void) {
  const files = memory.kind === "folder" ? [memory.global, memory.folder] : [memory.global];
  const editedByUser = async () => String(await Promise.all(files.map((file) => file.editedByUser())));
  let seen = await editedByUser();
  let note = await memoryNote(memory, warn);
  return async () => {
    const now = await editedByUser();
    if (now !== seen) {
      note = await memoryNote(memory, warn);
      seen = now;
    }
    return note;
  };
}

async function memoryNote(memory: Memory, warn: (message: string) => void) {
  const scopes: [scope: string, file: MemoryFile][] = [["global", memory.global]];
  if (memory.kind === "folder") scopes.push(["folder", memory.folder]);
  const blocks: string[] = [];
  for (const [scope, file] of scopes) {
    try {
      const notes = await file.forInstructions();
      if (notes) blocks.push(`<memory scope="${scope}" file="${shownPath(file.path)}">\n${framed(notes)}\n</memory>`);
    } catch (error) {
      warn(messageOf(error));
    }
  }
  return blocks.length === 0 ? undefined : [PREAMBLE, ...blocks].join("\n\n");
}
