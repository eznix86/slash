import { type Background, backgroundOf } from "~/console/rendering/theme.ts";

type Environment = Record<string, string | undefined>;

type Ink =
  | "strong"
  | "text"
  | "muted"
  | "dim"
  | "added"
  | "removed"
  | "warning"
  | "yes"
  | "no"
  | "comment"
  | "string"
  | "number"
  | "keyword";

const gray = (tone: number) => `38;5;${tone}`;

const INKS = {
  dark: {
    strong: `1;${gray(255)}`,
    text: gray(252),
    muted: gray(250),
    dim: gray(245),
    added: gray(71),
    removed: gray(167),
    warning: gray(178),
    yes: `1;${gray(71)}`,
    no: `1;${gray(167)}`,
    comment: gray(243),
    string: gray(144),
    number: gray(173),
    keyword: gray(110),
  },
  light: {
    strong: `1;${gray(235)}`,
    text: gray(238),
    muted: gray(241),
    dim: gray(246),
    added: gray(28),
    removed: gray(160),
    warning: gray(130),
    yes: `1;${gray(28)}`,
    no: `1;${gray(160)}`,
    comment: gray(242),
    string: gray(58),
    number: gray(130),
    keyword: gray(25),
  },
} satisfies Record<Background, Record<Ink, string>>;

const SIXTEEN = {
  strong: "1",
  text: "",
  muted: "",
  dim: "2",
  added: "32",
  removed: "31",
  warning: "7;1",
  yes: "1;32",
  no: "1;31",
  comment: "2",
  string: "32",
  number: "35",
  keyword: "1",
} satisfies Record<Ink, string>;

export const GREEN = { bright: "#35D491", deep: "#1C9A68" } as const;

const ACCENT = { dark: GREEN.bright, light: "#12704B" } satisfies Record<Background, string>;

const SIXTEEN_COLORS = /^(?:xterm|linux|screen|ansi|vt100|vt220|rxvt)$|-16color$/;

export const isDumb = (env: Environment) => env.TERM === "dumb";

export function colorDepth(env: Environment) {
  if (/truecolor|24bit/.test(env.COLORTERM ?? "")) return "ansi-16m";
  return !env.COLORTERM && SIXTEEN_COLORS.test(env.TERM ?? "") ? "ansi-16" : "ansi-256";
}

export function createPalette(env: Environment) {
  const depth = colorDepth(env);
  const colors = !env.NO_COLOR && !isDumb(env);
  const wrap = (open: () => string) => (part: string) => {
    const opened = colors && part ? open() : "";
    return opened ? `${opened}${part}\x1b[0m` : part;
  };
  const paint = (ink: Ink) => {
    return wrap(() => {
      const style = depth === "ansi-16" ? SIXTEEN[ink] : INKS[backgroundOf(env)][ink];
      return style && `\x1b[${style}m`;
    });
  };

  return {
    colors,
    depth,
    background: () => backgroundOf(env),
    strong: paint("strong"),
    text: paint("text"),
    muted: paint("muted"),
    dim: paint("dim"),
    accent: wrap(() => (depth === "ansi-16" ? "\x1b[32m" : (Bun.color(ACCENT[backgroundOf(env)], depth) ?? ""))),
    added: paint("added"),
    removed: paint("removed"),
    warning: paint("warning"),
    yes: paint("yes"),
    no: paint("no"),
    code: {
      comment: paint("comment"),
      string: paint("string"),
      number: paint("number"),
      keyword: paint("keyword"),
    },
  };
}

export type Palette = ReturnType<typeof createPalette>;
