import type { Terminal } from "~/console/terminal.ts";
import type { Catalog } from "~/models/catalog.ts";

export async function providerOptions(catalog: Catalog) {
  const providers = await catalog.providers();
  return providers.map(({ provider, connected }) => ({
    value: provider.id,
    label: provider.name,
    hint: provider.id,
    tag: connected ? "connected" : undefined,
  }));
}

export async function chooseProvider({ catalog, terminal }: { catalog: Catalog; terminal: Terminal }) {
  const id = await terminal.choose("Choose a provider", await providerOptions(catalog));
  return (await catalog.providers()).find((entry) => entry.provider.id === id)!;
}
