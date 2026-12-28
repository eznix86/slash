import { createKeyboard, type KeyboardView } from "~/console/prompts/keyboard.ts";

const say = (line: string) => void process.stdout.write(`[${line}]\n`);
const nothing = () => {};

const view: KeyboardView = {
  toggleDetails: nothing,
  cycleThinking: nothing,
  sendAway: nothing,
  pressed: nothing,
  typedAhead: nothing,
  suspend: () => say("suspend"),
  resume: nothing,
  steer: () => false,
  stopPress: () => false,
  isSpent: () => false,
};

const keyboard = createKeyboard((escape) => void process.stderr.write(escape), view);
const askedAt = performance.now();
await keyboard.ask(nothing);
await Bun.sleep(Number(process.argv[2] ?? 0));
const endedAt = performance.now();

if (process.argv[3] === "exit") {
  await keyboard.awaitAnswer();
  say(`waited ${Math.round(performance.now() - endedAt)} of ${Math.round(performance.now() - askedAt)}`);
  process.exit(0);
}

keyboard.hold();
keyboard.listen(() => {
  for (let key = keyboard.next(); key; key = keyboard.next()) say(key.name === "text" ? key.text : key.name);
});
say("ready");
