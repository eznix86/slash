import type { App } from "~/app.ts";
import { screenChanges } from "~/commands/screen-changes.ts";
import { isResting, pauseWords } from "~/agent/web/pauses.ts";
import type { Service } from "~/agent/web/services/service.ts";
import { serviceNamed, SERVICE_IDS, SERVICES } from "~/agent/web/services/table.ts";
import { spelled } from "~/config/name.ts";
import type { SettingRow, SettingsAnswer } from "~/console/prompts/settings-list.ts";
import { looksSecret } from "~/memory/secret.ts";
import { Interrupted } from "~/support/interrupt.ts";
import { messageOf } from "~/support/message-of.ts";

const HELP = "↑↓ select · space on or off · enter key · esc back";
const LONGEST_WORD = 15;
const DAMAGED = "key file damaged";

async function statesOf({ settings, search, clock }: App) {
  const off = await settings.searchOff();
  const paused = await search.pauses.all();
  let damage: string | undefined;
  const states = await Promise.all(
    SERVICES.map(async (service) => {
      const pause = paused[service.id];
      const key = await search.keyOf(service.id).catch((error: unknown) => void (damage = messageOf(error)));
      return {
        service,
        isOn: !off.includes(service.id),
        key,
        pause: pause && isResting(pause, clock.now(), key) ? pauseWords(pause, clock.now()) : undefined,
      };
    }),
  );
  return { states, damage };
}

type State = Awaited<ReturnType<typeof statesOf>>["states"][number];

function keyWord({ key }: State, damage: string | undefined, own: string) {
  if (damage !== undefined) return DAMAGED;
  return key === undefined ? "free" : own;
}

export async function searchSummary(app: App) {
  const { states, damage } = await statesOf(app);
  if (damage !== undefined) return DAMAGED;
  const on = states.filter(({ isOn }) => isOn);
  const keyed = on.filter(({ key }) => key !== undefined).length;
  const [only] = on;
  if (on.length === 1) return `${only!.service.name}${keyed ? " with a key" : ""}`;
  return `${on.length} services${keyed ? `, ${keyed} with a key` : ""}`;
}

export async function searchLines(app: App) {
  const { states, damage } = await statesOf(app);
  if (damage !== undefined) app.terminal.warn(damage);
  return states.map((state) => {
    const { service, isOn, pause } = state;
    return [service.id, isOn ? "on" : "off", keyWord(state, damage, "key"), ...(pause ? [pause] : [])].join("\t");
  });
}

export async function turnService({ settings, search }: App, id: string, on: boolean) {
  await settings.turnSearch(id, on, SERVICE_IDS);
  if (on) await search.pauses.lift(id);
}

export async function changeSearch(app: App, value: string) {
  const words = value.split(/\s+/);
  const [id = "", state, ...more] = words;
  const service = serviceNamed(id);
  if (service && more.length === 0 && (state === "on" || state === "off")) {
    return turnService(app, service.id, state === "on");
  }
  const addKey = `To add a key, run ${spelled("settings")} and open Web search.`;
  if (words.some((word) => word.length > LONGEST_WORD || looksSecret(word))) {
    throw new Error(`That looks like a key. A typed key stays in the shell history, so it is not read here. ${addKey}`);
  }
  throw new Error(`Use web-search <service> on or off. The services are ${SERVICE_IDS.join(", ")}. ${addKey}`);
}

async function serviceRows(app: App) {
  const { states, damage } = await statesOf(app);
  const rows = states.map((state): SettingRow<string> => {
    const { service, isOn, pause } = state;
    const value = [isOn ? "on" : "off", keyWord(state, damage, "your key"), ...(pause ? [pause] : [])].join(" · ");
    return { kind: "both", name: service.id, text: service.name, value };
  });
  return { rows, damage };
}

async function changeKey(app: App, { id, name }: Service) {
  const hasKey = (await app.search.keyOf(id)) !== undefined;
  const options = [
    { value: "save", label: hasKey ? "Replace the key" : "Add a key" },
    ...(hasKey ? [{ value: "remove", label: "Remove the key" }] : []),
  ];
  if ((await app.terminal.choose(name, options)) === "remove") return app.search.removeKey(id);
  const key = (await app.terminal.ask(`API key for ${name}`, { isSecret: true })).trim();
  if (!/^[\x21-\x7e]+$/.test(key)) throw new Error("A key has no spaces or special characters. Nothing changed.");
  await app.search.saveKey(id, key);
}

export async function showSearch(app: App) {
  let { rows, damage: problem } = await serviceRows(app);
  let at = rows[0]!.name;
  const changes = screenChanges();

  function toggle(id: string) {
    changes.add(
      async () => {
        const off = await app.settings.searchOff();
        await turnService(app, id, off.includes(id));
        ({ rows, damage: problem } = await serviceRows(app));
      },
      (error) => (problem = messageOf(error)),
    );
  }

  for (;;) {
    const source = { title: "Web search", help: HELP, rows: () => rows, problem: () => problem, toggle };
    const answer: SettingsAnswer<string> = await app.terminal.editSettings(source, at, changes.paintWith);
    await changes.close();
    const { damage } = await serviceRows(app);
    if (answer.kind === "closed" && problem !== undefined && problem !== damage) throw new Error(problem);
    if (answer.kind === "closed") return;
    at = answer.name;
    try {
      await changeKey(app, serviceNamed(at)!);
      problem = undefined;
    } catch (error) {
      problem = error instanceof Interrupted ? undefined : messageOf(error);
    }
    const next = await serviceRows(app);
    rows = next.rows;
    problem ??= next.damage;
  }
}
