const DARK = { strong: 255, text: 252, muted: 250, dim: 245 };
const LIGHT = { strong: 235, text: 238, muted: 241, dim: 247 };
const WARNING = { dark: 178, light: 130 };
const DARK_CODE = { comment: 243, string: 144, number: 173, keyword: 110 };
const LIGHT_CODE = { comment: 245, string: 100, number: 130, keyword: 25 };
const ADDED = 71;
const REMOVED = 167;

export const GREEN = { bright: "#35D491", deep: "#1C9A68" } as const;

export function colorDepth(env: Record<string, string | undefined>) {
  return /truecolor|24bit/.test(env.COLORTERM ?? "") ? "ansi-16m" : "ansi-256";
}

export function createPalette(env: Record<string, string | undefined>) {
  const background = Number(env.COLORFGBG?.split(";").at(-1) ?? 0);
  const isLight = background === 7 || (background >= 9 && background <= 15);
  const grays = isLight ? LIGHT : DARK;
  const code = isLight ? LIGHT_CODE : DARK_CODE;
  const colors = !env.NO_COLOR;
  const wrap = (open: string) => (part: string) => (colors && part ? `${open}${part}\x1b[0m` : part);
  const paint = (style: string) => wrap(`\x1b[${style}m`);
  const gray = (tone: number) => paint(`38;5;${tone}`);

  return {
    colors,
    strong: paint(`1;38;5;${grays.strong}`),
    text: gray(grays.text),
    muted: gray(grays.muted),
    dim: gray(grays.dim),
    accent: wrap(Bun.color(isLight ? GREEN.deep : GREEN.bright, colorDepth(env)) ?? ""),
    added: gray(ADDED),
    removed: gray(REMOVED),
    warning: gray(isLight ? WARNING.light : WARNING.dark),
    yes: paint(`1;38;5;${ADDED}`),
    no: paint(`1;38;5;${REMOVED}`),
    code: {
      comment: gray(code.comment),
      string: gray(code.string),
      number: gray(code.number),
      keyword: gray(code.keyword),
    },
  };
}

export type Palette = ReturnType<typeof createPalette>;
