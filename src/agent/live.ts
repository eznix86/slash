import type { Conversation, Harness } from "@earendil-works/pi-durable";

export type Live = { harness: () => Harness; root: () => Conversation };
