import type { Terminal } from "~/console/terminal.ts";
import type { Catalog } from "~/models/catalog.ts";

export async function chooseProvider({ catalog, terminal }: { catalog: Catalog; terminal: Terminal }) {
  const providers = await catalog.providers();
  const id = await terminal.choose(
    "Choose a provider",
    providers.map(({ provider, connected }) => ({
      value: provider.id,
      label: provider.name,
      hint: provider.id,
      tag: connected ? "connected" : undefined,
    })),
  );
  return providers.find((entry) => entry.provider.id === id)!;
}
