import { type Language, languageOf, type TokenKind } from "~/console/rendering/languages.ts";
import type { Palette } from "~/console/rendering/palette.ts";

const WORD = String.raw`[A-Za-z_$][\w$]*`;

const patterns = new Map<Language, RegExp>();

function patternOf(language: Language) {
  let pattern = patterns.get(language);
  if (!pattern) {
    const rules = language.rules.map(([, source]) => `(${source})`);
    pattern = new RegExp([...rules, `(${WORD})`].join("|"), "gs");
    patterns.set(language, pattern);
  }
  return pattern;
}

function inks(palette: Palette) {
  return { ...palette.code, added: palette.added, removed: palette.removed } satisfies Record<
    TokenKind,
    (part: string) => string
  >;
}

export function painterFor(wordOrPath: string, palette: Palette) {
  const language = languageOf(wordOrPath);
  if (!language || !palette.colors) return undefined;
  const { rules, keywords, anyCase } = language;
  const pattern = patternOf(language);
  const ink = inks(palette);
  const isKeyword = (word: string) => keywords?.has(anyCase ? word.toLowerCase() : word) === true;

  return (line: string) =>
    line.replace(pattern, (token: string, ...groups: unknown[]) => {
      const rule = rules[groups.findIndex((group) => group !== undefined)];
      if (rule) return ink[rule[0]](token);
      return isKeyword(token) ? ink.keyword(token) : token;
    });
}
