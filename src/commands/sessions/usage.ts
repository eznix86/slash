import { forStream } from "~/console/rendering/rows.ts";
import { join } from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { getPromptCacheTtlMs, type Message } from "@earendil-works/pi-ai";
import { recordedEntries } from "~/agent/recorded-entries.ts";
import type { App } from "~/app.ts";
import type { Stay } from "~/commands/chat/stay.ts";
import { noSessions } from "~/commands/sessions/session-list.ts";
import { sayUnread } from "~/commands/sessions/unread-line.ts";
import { createPalette } from "~/console/rendering/palette.ts";
import { currentSessionNow } from "~/sessions/current-session.ts";
import { describePlace, type PlaceKind } from "~/sessions/place.ts";
import { sessionIds } from "~/sessions/session-ids.ts";
import { type CacheLife, cacheMisses } from "~/agent/usage/cache-misses.ts";
import { contextParts } from "~/agent/usage/context-parts.ts";
import { usagePage } from "~/commands/sessions/usage-page.ts";
import { readSession } from "~/agent/usage/read.ts";
import { spend } from "~/agent/usage/spend.ts";

const NO_ANSWER = "No answer yet in this session.";

export async function usageCommand(app: App, { place: kind }: { place: PlaceKind }) {
  const place = await describePlace(kind, process.cwd(), app.home);
  const id = currentSessionNow(place.sessions, sessionIds(place.sessions));
  if (id === undefined) return app.terminal.note(noSessions(place));
  const isStyled = app.terminal.streamsAnswers;
  const page = await pageOf(app, join(place.sessions, id), isStyled ? process.env : { NO_COLOR: "1" });
  if (page !== undefined) process.stdout.write(forStream(`${page}\n`, process.stdout));
}

export async function showUsage(app: App, { present }: Stay) {
  const page = await pageOf(app, join(present.place.sessions, present.sessionId), process.env);
  if (page !== undefined) app.terminal.printPast(page);
}

async function pageOf(app: App, session: string, env: Record<string, string | undefined>) {
  const { entries, skipped } = recordedEntries(session);
  sayUnread(app.terminal, skipped);
  if (!entries.some(isAnswer)) return void app.terminal.note(NO_ANSWER);
  const { models } = app.catalog;
  const { view, model, spent } = await readSession(session, models, BACKGROUND_CONTEXT);
  const cacheLife: CacheLife = ({ provider, modelId }, cacheRetention) => {
    const found = models.getModel(provider, modelId);
    return found && getPromptCacheTtlMs(found, { cacheRetention });
  };
  const usage = {
    context: contextParts(view, systemMessages(view.messages, entries)),
    contextWindow: model && models.getModel(model.provider, model.modelId)?.contextWindow,
    misses: cacheMisses(entries, cacheLife),
    cost: spend(spent),
  };
  const columns = process.stdout.columns || process.stderr.columns || 80;
  return usagePage(usage, { columns, palette: createPalette(env) });
}

function isAnswer({ model }: { model?: readonly Message[] }) {
  const message = model?.[0];
  return message?.role === "assistant" && message.stopReason !== "error" && message.stopReason !== "aborted";
}

function systemMessages(current: readonly Message[], entries: ReturnType<typeof recordedEntries>["entries"]) {
  const inContext = current.filter((message) => message.role === "system");
  if (inContext.length > 0) return inContext;
  return entries.flatMap((entry) => entry.model ?? []).filter((message) => message.role === "system");
}
