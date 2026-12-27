import type { ConversationDocToken, ConversationView, InboxState, JsonObject } from "@earendil-works/pi-durable";

export function readDoc<T extends JsonObject>(view: ConversationView, doc: ConversationDocToken<T>) {
  return view.docs[doc.definition.kind] as T | undefined;
}

export function queuedInputs(inbox: InboxState | undefined) {
  return (inbox?.items ?? []).flatMap((item) =>
    item.mode === "write" || item.entry || typeof item.content !== "string"
      ? []
      : [{ id: item.id, text: item.content, mode: item.mode }],
  );
}
