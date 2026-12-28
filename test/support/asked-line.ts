import { createKeyboard, type KeyboardView } from "~/console/prompts/keyboard.ts";

const say = (line: string) => void process.stdout.write(`[${line}]\n`);
const nothing = () => {};

const view: KeyboardView = {
  toggleDetails: nothing,
  cycleThinking: nothing,
  sendAway: nothing,
  pressed: nothing,
  typedAhead: nothing,
  suspend: nothing,
  resume: nothing,
  steer: () => false,
  stopPress: () => false,
  isSpent: () => false,
};

const setRawMode = process.stdin.setRawMode.bind(process.stdin);
const startedAt = performance.now();
process.stdin.setRawMode = (isRaw) => {
  if (!isRaw && performance.now() - startedAt > 300) {
    say("switching");
    Bun.sleepSync(500);
  }
  return setRawMode(isRaw);
};

const keyboard = createKeyboard(nothing, view);
keyboard.readLines({
  ready: () => say("prompt"),
  returned: nothing,
  line(typed) {
    say(`line ${typed}`);
    process.exit(0);
  },
});
