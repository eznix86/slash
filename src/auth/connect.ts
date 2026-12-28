import type { AuthType } from "@earendil-works/pi-ai";
import type { Provider } from "@earendil-works/pi-ai/models";
import { askInTerminal } from "~/auth/sign-in-prompts.ts";
import { loginMethods } from "~/models/catalog.ts";
import { abortOnCtrlC, Interrupted } from "~/support/interrupt.ts";
import { chooseDefaultModel, type ModelChooser } from "~/models/choose-default.ts";
import type { Home } from "~/config/home.ts";
import { COMMAND_NAME, spelled } from "~/config/name.ts";
import { messageOf } from "~/support/message-of.ts";

const AGAIN = `Run ${spelled("providers")} to try again.`;

export const TRY_NEXT = `Try: ${COMMAND_NAME} what does this folder do?`;

export type SignIn = ModelChooser & { home: Pick<Home, "deviceId"> };

export async function authenticate(signIn: SignIn, provider: Provider, method?: AuthType) {
  const { terminal } = signIn;
  using _keyboard = terminal.holdKeyboard();
  const methods = loginMethods(provider);
  method ??= methods.length === 1 ? methods[0]!.value : await terminal.choose(`Connect ${provider.name}`, methods);
  await logIn(signIn, provider, method);
  terminal.note(`${provider.name} is connected`);
}

export async function connect(signIn: SignIn, provider: Provider, method?: AuthType) {
  const { catalog, settings, terminal } = signIn;
  using _keyboard = terminal.holdKeyboard();
  const isFirst = (await catalog.connectedIds()).size === 0;
  await authenticate(signIn, provider, method);
  if (isFirst && !(await settings.savedModel())) await chooseDefaultModel(signIn);
  return isFirst;
}

async function logIn({ catalog, home, terminal }: SignIn, provider: Provider, method: AuthType) {
  const login = new AbortController();
  await using _interrupt = abortOnCtrlC(async () => login.abort(new Interrupted()));
  const expiry = setTimeout(() => login.abort(new Error(`The login took too long. ${AGAIN}`)), 15 * 60_000);
  try {
    await catalog.models.login(provider.id, method, askInTerminal(terminal, login), { getDeviceId: home.deviceId });
  } catch (error) {
    login.signal.throwIfAborted();
    if (method !== "oauth") throw error;
    throw new Error(`${messageOf(error).replace(/\.$/, "")}. ${AGAIN}`, { cause: error });
  } finally {
    clearTimeout(expiry);
  }
}
