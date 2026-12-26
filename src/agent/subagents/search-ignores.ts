import { dirname, join, relative, sep } from "node:path";

type Rule = { base: string; pattern: Bun.Glob; isNegated: boolean; isFolderOnly: boolean };

function ruleOf(base: string, line: string): Rule[] {
  const text = line.replace(/(?<!\\) +$/, "");
  if (!text || text.startsWith("#")) return [];
  const isNegated = text.startsWith("!");
  const named = isNegated ? text.slice(1) : text;
  const isFolderOnly = named.endsWith("/");
  const path = isFolderOnly ? named.slice(0, -1) : named;
  const anchored = path.includes("/") ? path.replace(/^\//, "") : `**/${path}`;
  const pattern = new Bun.Glob(anchored.replace(/[{}]/g, "\\$&"));
  return [{ base, pattern, isNegated, isFolderOnly }];
}

async function rulesIn(folder: string) {
  const text = await Bun.file(join(folder, ".gitignore"))
    .text()
    .catch(() => "");
  return text.split(/\r?\n/).flatMap((line) => ruleOf(folder, line));
}

async function foldersFromRepository(folder: string): Promise<string[]> {
  const above: string[] = [];
  for (let at = folder; ; at = dirname(at)) {
    above.unshift(at);
    const git = join(at, ".git");
    const isRoot = (await Bun.file(join(git, "HEAD")).exists()) || (await Bun.file(git).exists());
    if (isRoot) return above;
    if (at === dirname(at)) return [folder];
  }
}

export type Ignores = {
  inside: (folder: string) => Promise<Ignores>;
  has: (path: string, isFolder: boolean) => boolean;
};

function ignoresOf(rules: Rule[]): Ignores {
  return {
    inside: async (folder) => ignoresOf([...rules, ...(await rulesIn(folder))]),
    has(path, isFolder) {
      const last = rules.findLast(
        (rule) =>
          (isFolder || !rule.isFolderOnly) && rule.pattern.match(relative(rule.base, path).split(sep).join("/")),
      );
      return last !== undefined && !last.isNegated;
    },
  };
}

export async function ignoresAbove(folder: string) {
  let ignores = ignoresOf([]);
  for (const above of (await foldersFromRepository(folder)).slice(0, -1)) ignores = await ignores.inside(above);
  return ignores;
}
