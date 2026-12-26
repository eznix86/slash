import { SessionFailed } from "@earendil-works/pi-durable";

export const isSessionFailure = (error: unknown): error is Error => error instanceof SessionFailed;
