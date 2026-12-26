export const shellQuoted = (word: string) => `'${word.replaceAll("'", `'\\''`)}'`;
