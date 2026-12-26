import { FileCredentialStore } from "~/auth/credentials.ts";

const [path, lockPath] = process.argv.slice(2) as [string, string];
const store = new FileCredentialStore(path, lockPath);

await Promise.all(
  Array.from({ length: 10 }, () =>
    store.modify("anthropic", async (current) => {
      const refreshed = current?.type === "oauth" ? Number(current.refresh) : 0;
      await Bun.sleep(5);
      return { type: "oauth", access: "a", refresh: String(refreshed + 1), expires: 0 };
    }),
  ),
);
