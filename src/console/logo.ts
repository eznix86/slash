type Tone = "#" | "+";

const TONES = { "#": "#35D491", "+": "#1C9A68" } satisfies Record<Tone, string>;

const PIXELS = [
  "    ###########",
  "    ###########",
  "    ###########",
  "   ++++        ",
  "   ++++        ",
  "   ++++        ",
  "  ###########  ",
  "  ###########  ",
  "  ###########  ",
  "        ++++   ",
  "        ++++   ",
  "        ++++   ",
  "###########    ",
  "###########    ",
  "###########    ",
];

export function drawLogo(env: Record<string, string | undefined>) {
  const paint = painter(env);
  const lines: string[] = [];
  for (let row = 0; row < PIXELS.length; row += 2) {
    const below = PIXELS[row + 1];
    lines.push([...PIXELS[row]!].map((top, column) => cell(toneOf(top), toneOf(below?.[column]), paint)).join(""));
  }
  return `${lines.map((line) => line.trimEnd()).join("\n")}\n`;
}

type Paint = (part: string, front: Tone, back?: Tone) => string;

function cell(top: Tone | undefined, bottom: Tone | undefined, paint: Paint) {
  if (!top) return bottom ? paint("▄", bottom) : " ";
  if (!bottom) return paint("▀", top);
  return top === bottom ? paint("█", top) : paint("▀", top, bottom);
}

function toneOf(pixel: string | undefined): Tone | undefined {
  return pixel === "#" || pixel === "+" ? pixel : undefined;
}

function painter(env: Record<string, string | undefined>): Paint {
  if (env.NO_COLOR) return (part, _front, back) => (back ? "█" : part);
  const depth = /truecolor|24bit/.test(env.COLORTERM ?? "") ? "ansi-16m" : "ansi-256";
  const front = (tone: Tone) => Bun.color(TONES[tone], depth) ?? "";
  const behind = (tone: Tone) => front(tone).replace("[38;", "[48;");
  return (part, tone, back) => `${front(tone)}${back ? behind(back) : ""}${part}\x1b[0m`;
}
