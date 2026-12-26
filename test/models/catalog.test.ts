import { expect, test } from "bun:test";
import { InMemoryCredentialStore } from "@earendil-works/pi-ai";
import { fauxProvider } from "@earendil-works/pi-ai/providers/faux";
import { openCatalog } from "~/models/catalog.ts";

test("a connection without a stored key never picks up an API key from the environment", async () => {
  const faux = fauxProvider({ provider: "cloud" });
  const apiKey = {
    name: "Cloud credentials",
    resolve: async ({ ctx }: { ctx: { env(name: string): Promise<string | undefined> } }) => ({
      auth: { apiKey: await ctx.env("CLOUD_API_KEY") },
      env: { project: (await ctx.env("CLOUD_PROJECT")) ?? "" },
    }),
  };
  const credentials = new InMemoryCredentialStore();
  await credentials.modify("cloud", async () => ({ type: "api_key" }));
  const catalog = openCatalog([{ ...faux.provider, auth: { apiKey } }], credentials);

  process.env.CLOUD_API_KEY = "billed-by-surprise";
  process.env.CLOUD_PROJECT = "my-project";
  try {
    const resolved = await catalog.models.getAuth("cloud");
    expect(resolved?.auth.apiKey).toBeUndefined();
    expect(resolved?.env).toEqual({ project: "my-project" });
  } finally {
    delete process.env.CLOUD_API_KEY;
    delete process.env.CLOUD_PROJECT;
  }
});
