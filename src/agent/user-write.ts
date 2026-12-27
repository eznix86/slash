import type { SubmissionDraft } from "@earendil-works/pi-durable";

type Head = Pick<Extract<SubmissionDraft, { type: "write" }>["entry"], "kind" | "data">;

export function userWrite(head: Head, content: string) {
  const message = { role: "user" as const, content, timestamp: Date.now() };
  return { type: "write", entry: { ...head, model: [message] } } satisfies SubmissionDraft;
}
