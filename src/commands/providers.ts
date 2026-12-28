import type { App } from "~/app.ts";
import { loginMethods } from "~/models/catalog.ts";
import { chooseProvider } from "~/auth/choose-provider.ts";
import { connect, TRY_NEXT } from "~/auth/connect.ts";
import { COMMAND_NAME } from "~/config/name.ts";
import { clean } from "~/console/rendering/clean.ts";

export async function providersCommand(app: App) {
  const { catalog, terminal } = app;
  if (!terminal.opensScreens) {
    for (const { provider, connected } of await catalog.providers()) {
      process.stdout.write(
        `${[clean(provider.id), clean(provider.name), connected ? "connected" : ""].join("\t").trimEnd()}\n`,
      );
    }
    terminal.insteadOfList(`Connect one with ${COMMAND_NAME} providers in a full terminal`);
    return;
  }
  using _keyboard = terminal.holdKeyboard();
  const { provider, connected } = await chooseProvider(app);
  if (!connected) {
    if (await connect(app, provider)) terminal.note(TRY_NEXT);
    return;
  }

  const action = await terminal.choose(`${provider.name} is connected`, [
    ...loginMethods(provider),
    { value: "disconnect" as const, label: "Disconnect" },
  ]);
  if (action !== "disconnect") return void (await connect(app, provider, action));
  await catalog.models.logout(provider.id);
  terminal.note(`${provider.name} is disconnected`);
}
