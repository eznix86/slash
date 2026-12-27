import { expect, test } from "bun:test";
import { createModels } from "@earendil-works/pi-ai/models";
import { registerBunOAuthFlows } from "@earendil-works/pi-ai/bun-oauth";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";
import { failureLine } from "~/agent/run.ts";
import { messageOf } from "~/support/message-of.ts";

test.each([
  ["OAuth refresh failed for gamma", "Check your network. If it works, run / providers to sign in again."],
  ["401 authentication_error", "Run / providers to sign in again."],
  ["429 rate_limit_error", "Wait, or choose another model with / models."],
  ["You have hit your ChatGPT usage limit. Try again in ~12 min.", "~12 min. Wait, or choose another model"],
  ["fetch failed", "Check your network, then ask again."],
])("a run that failed with %s names the next step", (detail, step) => {
  expect(failureLine({ reason: "error", detail })).toContain(step);
});

test("a failure that the user cannot act on is left as it is", () => {
  expect(failureLine({ reason: "error", detail: "the model is gone" })).toBe("Run failed (error): the model is gone");
});

async function refreshFailure(fetching: () => Promise<Response>) {
  const stored = { type: "oauth" as const, access: "a", refresh: "r", expires: 0 };
  const models = createModels({
    credentials: {
      read: async () => stored,
      list: async () => [],
      modify: async (_id, change) => await change(stored),
      delete: async () => {},
    },
  });
  models.setProvider(anthropicProvider());
  const real = globalThis.fetch;
  globalThis.fetch = fetching as unknown as typeof fetch;
  try {
    await models.getAuth(models.getModels("anthropic")[0]!);
  } catch (error) {
    return failureLine({ reason: "error", detail: messageOf(error) });
  } finally {
    globalThis.fetch = real;
  }
  throw new Error("The refresh did not fail");
}

test("a sign-in that cannot be refreshed for lack of a network points to the network", async () => {
  registerBunOAuthFlows();
  const line = await refreshFailure(() => Promise.reject(new TypeError("Unable to connect")));
  expect(line).toEndWith("Check your network, then ask again.");
});

test("a sign-in that the provider refuses to refresh points to the providers", async () => {
  registerBunOAuthFlows();
  const line = await refreshFailure(async () => new Response("invalid_grant", { status: 400 }));
  expect(line).toEndWith("run / providers to sign in again.");
});
