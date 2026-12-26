import type { App } from "~/app.ts";
import { loginMethods } from "~/models/catalog.ts";
import { connect } from "~/auth/connect.ts";
import { clean } from "~/console/rendering/clean.ts";

export async function providersCommand(app: App) {
  const { catalog, terminal } = app;
  const providers = await catalog.providers();
  if (!terminal.opensScreens) {
    for (const { provider, connected } of providers) {
      process.stdout.write(
        `${[clean(provider.id), clean(provider.name), connected ? "connected" : ""].join("\t").trimEnd()}\n`,
      );
    }
    return;
  }
  using _keyboard = terminal.holdKeyboard();
  const id = await terminal.choose(
    "Choose a provider",
    providers.map(({ provider, connected }) => ({
      value: provider.id,
      label: provider.name,
      hint: provider.id,
      tag: connected ? "connected" : undefined,
    })),
  );
  const { provider, connected } = providers.find((entry) => entry.provider.id === id)!;
  if (!connected) return connect(app, provider);

  const action = await terminal.choose(`${provider.name} is connected`, [
    ...loginMethods(provider),
    { value: "disconnect" as const, label: "Disconnect" },
  ]);
  if (action !== "disconnect") return connect(app, provider, action);
  await catalog.models.logout(provider.id);
  terminal.note(`${provider.name} is disconnected`);
}
