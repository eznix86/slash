export type TokenKind = "comment" | "string" | "number" | "keyword" | "added" | "removed";

export type Rule = readonly [TokenKind, string];

export type Language = {
  rules: readonly Rule[];
  keywords?: ReadonlySet<string>;
  anyCase?: boolean;
};

const words = (list: string) => new Set(list.split(" "));

const DOUBLE = String.raw`"[^"\\]*(?:\\.[^"\\]*)*(?:"|\\?$)`;
const SINGLE = String.raw`(?:(?<![\w])|(?<=\b[rbfRBF]{1,2}))'[^'\\]*(?:\\.[^'\\]*)*(?:'|\\?$)`;
const BACKTICK = String.raw`${"`"}[^${"`"}\\]*(?:\\.[^${"`"}\\]*)*(?:${"`"}|\\?$)`;
const CHARACTER = String.raw`'(?:\\[^']{1,10}|[^'\\])'`;
const SLASHES = String.raw`//.*`;
const BLOCK = String.raw`/\*.*?(?:\*/|$)`;
const STARRED = String.raw`^\s*\*(?=[\s/]|$).*`;
const HASH = String.raw`(?<![^\s;(|&])#.*`;

const C_COMMENTS: Rule[] = [
  ["comment", SLASHES],
  ["comment", BLOCK],
  ["comment", STARRED],
];
const QUOTED: Rule[] = [
  ["string", DOUBLE],
  ["string", SINGLE],
];
const NUMBER: Rule = ["number", String.raw`(?<![\w$.])\d[\w.]*`];

const cLike = (keywords: string, ...strings: Rule[]): Language => ({
  rules: [...C_COMMENTS, ["string", DOUBLE], ...strings, NUMBER],
  keywords: words(keywords),
});

const SCRIPT_WORDS =
  "abstract as async await boolean break case catch class const continue debugger declare default delete do else " +
  "enum export extends false finally for from function get if implements import in instanceof interface is keyof " +
  "let new null number of private protected public readonly return satisfies set static string super switch this " +
  "throw true try type typeof undefined unknown var void while yield";

const C_WORDS =
  "abstract auto bool boolean break byte case catch char class const continue default delete do double else enum " +
  "extends false final finally float for if implements import include instanceof int interface long namespace new " +
  "null nullptr override package private protected public record return short signed sizeof static struct super " +
  "switch template this throw throws true try typedef typename union unsigned using var virtual void volatile while";

const LANGUAGES = {
  script: cLike(SCRIPT_WORDS, ["string", SINGLE], ["string", BACKTICK]),
  c: cLike(C_WORDS, ["string", CHARACTER]),
  go: cLike(
    "bool break byte case chan const continue default defer else error fallthrough false for func go goto if " +
      "import int interface map nil package range return rune select string struct switch true type var",
    ["string", CHARACTER],
    ["string", BACKTICK],
  ),
  rust: cLike(
    "as async await bool break const continue crate dyn else enum extern false fn for i32 i64 if impl in let loop " +
      "match mod move mut pub ref return self Self static str struct super trait true type u32 u64 u8 unsafe use " +
      "usize where while",
    ["string", CHARACTER],
  ),
  json: {
    rules: [
      ["keyword", String.raw`"[^"\\]*(?:\\.[^"\\]*)*"(?=\s*:)`],
      ["string", DOUBLE],
      ["comment", SLASHES],
      NUMBER,
    ],
    keywords: words("true false null"),
  },
  python: {
    rules: [
      ["comment", "#.*"],
      ["string", String.raw`""".*?(?:"""|$)`],
      ["string", String.raw`'''.*?(?:'''|$)`],
      ...QUOTED,
      NUMBER,
    ],
    keywords: words(
      "and as assert async await break class continue def del elif else except False finally for from global if " +
        "import in is lambda match None nonlocal not or pass raise return self True try while with yield",
    ),
  },
  php: {
    rules: [...C_COMMENTS, ["comment", String.raw`#(?!\[).*`], ...QUOTED, NUMBER],
    keywords: words(
      "abstract array as bool break case catch class clone const continue declare default do echo else elseif empty " +
        "enum extends false final finally float fn for foreach function global if implements include instanceof int " +
        "interface isset match namespace new null print private protected public readonly require return static " +
        "string switch this throw trait true try unset use var void while yield",
    ),
  },
  shell: {
    rules: [["comment", HASH], ...QUOTED, NUMBER],
    keywords: words(
      "break case cd continue do done echo elif else esac exit export fi for function if in local read return set " +
        "shift source then trap unset until while",
    ),
  },
  ruby: {
    rules: [["comment", HASH], ...QUOTED, NUMBER],
    keywords: words(
      "alias and attr_accessor attr_reader begin break case class def do else elsif end ensure extend false for if " +
        "in include module next nil not or private puts raise require rescue retry return self super then true " +
        "unless until when while yield",
    ),
  },
  sql: {
    rules: [["comment", "--.*"], ["comment", BLOCK], ...QUOTED, NUMBER],
    keywords: words(
      "add all alter and as asc begin between by case check column commit constraint create default delete desc " +
        "distinct drop else end exists foreign from full group having in index inner insert into is join key left " +
        "like limit not null offset on or order outer primary references returning right rollback select set table " +
        "then union unique update values view when where with",
    ),
    anyCase: true,
  },
  yaml: {
    rules: [["comment", HASH], ["keyword", String.raw`(?<![\w.-])[\w.-]+(?=:(?:\s|$))`], ...QUOTED, NUMBER],
    keywords: words("true false null yes no"),
  },
  toml: {
    rules: [
      ["comment", "#.*"],
      ["keyword", String.raw`^\s*\[.*?(?:\]+|$)`],
      ["keyword", String.raw`(?<![\w.-])[\w.-]+(?=\s*=)`],
      ...QUOTED,
      NUMBER,
    ],
    keywords: words("true false"),
  },
  markup: {
    rules: [
      ["comment", String.raw`<!--.*?(?:-->|$)`],
      ["keyword", String.raw`<[/!?]?[A-Za-z][\w:.-]*|[/?]?>`],
      ["string", String.raw`(?<==)(?:"[^"]*(?:"|$)|'[^']*(?:'|$))`],
    ],
  },
  css: {
    rules: [
      ["comment", BLOCK],
      ...QUOTED,
      ["keyword", String.raw`@[\w-]+`],
      ["keyword", String.raw`(?<![\w-])[\w-]+(?=\s*:(?:\s|$|\d|#))`],
      ["number", String.raw`#[\da-fA-F]{3,8}\b`],
      ["number", String.raw`(?<![\w-])\d[\d.]*(?:%|[a-z]+)?`],
    ],
  },
  diff: {
    rules: [
      ["keyword", "^@@.*"],
      ["added", String.raw`^\+.*`],
      ["removed", "^-.*"],
    ],
  },
} satisfies Record<string, Language>;

export type LanguageName = keyof typeof LANGUAGES;

const NAMES = {
  script: "ts tsx js jsx mjs cjs mts cts typescript javascript",
  c: "c h cc cpp cxx hpp c++ java cs csharp c#",
  go: "go golang",
  rust: "rs rust",
  json: "json jsonc jsonl json5",
  python: "py python python3",
  php: "php",
  shell: "sh bash zsh shell",
  ruby: "rb ruby",
  sql: "sql",
  yaml: "yaml yml",
  toml: "toml",
  markup: "html htm xml svg xhtml vue",
  css: "css scss",
  diff: "diff patch",
} satisfies Record<LanguageName, string>;

const BY_WORD = new Map(
  Object.entries(NAMES).flatMap(([name, spellings]) =>
    spellings.split(" ").map((spelling) => [spelling, name as LanguageName] as const),
  ),
);

export function languageOf(wordOrPath: string): Language | undefined {
  const lower = wordOrPath.toLowerCase();
  const name = BY_WORD.get(lower) ?? BY_WORD.get(lower.slice(lower.lastIndexOf(".") + 1));
  return name && LANGUAGES[name];
}
