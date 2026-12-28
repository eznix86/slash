export type Background = "light" | "dark";

type Environment = Record<string, string | undefined>;

const COLOR = /^rgba?:([\da-f]{1,4})\/([\da-f]{1,4})\/([\da-f]{1,4})/i;
const WEIGHTS = [0.299, 0.587, 0.114];

let answered: Background | undefined;

export function rememberBackground(answer: string) {
  const channels = COLOR.exec(answer)?.slice(1);
  if (!channels) return false;
  const before = answered;
  const brightness = channels.reduce(
    (sum, hex, at) => sum + (parseInt(hex, 16) / (16 ** hex.length - 1)) * WEIGHTS[at]!,
    0,
  );
  answered = brightness > 0.5 ? "light" : "dark";
  return answered !== before;
}

export function backgroundOf(env: Environment): Background {
  return answered ?? backgroundNamed(env.COLORFGBG) ?? "dark";
}

function backgroundNamed(colors: string | undefined): Background | undefined {
  const index = colors?.split(";").at(-1);
  if (index === undefined || !/^\d+$/.test(index)) return undefined;
  const number = Number(index);
  return number === 7 || (number >= 9 && number <= 15) ? "light" : "dark";
}
