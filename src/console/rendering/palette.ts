const DARK = { strong: 255, text: 252, muted: 250, dim: 245 };
const LIGHT = { strong: 235, text: 238, muted: 241, dim: 247 };
const ADDED = 71;
const REMOVED = 167;

export function createPalette(env: Record<string, string | undefined>) {
  const background = Number(env.COLORFGBG?.split(";").at(-1) ?? 0);
  const grays = background === 7 || (background >= 9 && background <= 15) ? LIGHT : DARK;
  const colors = !env.NO_COLOR;
  const paint = (style: string) => (part: string) => (colors && part ? `\x1b[${style}m${part}\x1b[0m` : part);
  const gray = (tone: number) => paint(`38;5;${tone}`);

  return {
    colors,
    strong: paint(`1;38;5;${grays.strong}`),
    text: gray(grays.text),
    muted: gray(grays.muted),
    dim: gray(grays.dim),
    added: gray(ADDED),
    removed: gray(REMOVED),
    yes: paint(`1;38;5;${ADDED}`),
    no: paint(`1;38;5;${REMOVED}`),
  };
}

export type Palette = ReturnType<typeof createPalette>;
