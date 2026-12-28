type Hit = { at: number; length: number };

type Pattern = (text: string) => Iterable<Hit>;

const matching = ({ source, flags }: RegExp): Pattern =>
  function* (text) {
    for (const one of text.matchAll(new RegExp(source, `${flags}g`))) yield { at: one.index, length: one[0].length };
  };

const SHELL_AFTER_A_PIPE = /\s*(sudo\s+)?(ba|z)?sh\b/y;

function* pipedToShell(text: string): Generator<Hit> {
  for (const { 0: part, index } of text.matchAll(/[^|\n]*(?:[|\n]|$)/g)) {
    if (!part.endsWith("|")) continue;
    const downloader = /(curl|wget)\b/.exec(part);
    SHELL_AFTER_A_PIPE.lastIndex = index + part.length;
    if (downloader && SHELL_AFTER_A_PIPE.test(text)) {
      const at = index + downloader.index;
      yield { at, length: SHELL_AFTER_A_PIPE.lastIndex - at };
    }
  }
}

const LONG_RUN = 160;

function* longRuns(text: string): Generator<Hit> {
  for (const { 0: run, index } of text.matchAll(/[A-Za-z0-9+/]+={0,2}/g)) {
    if (run.length >= LONG_RUN) yield { at: index, length: run.length };
  }
}

const either = (...patterns: Pattern[]): Pattern =>
  function* (text) {
    for (const pattern of patterns) yield* pattern(text);
  };

export const PATTERNS = {
  network: matching(
    /\bfetch\(|require\(['"](node:)?(https?|net|dns|dgram)['"]\)|from ['"](node:)?(https?|net|dns)['"]|urllib\.request|urlopen|requests\.(get|post)|socket\.socket|\bcurl\s|\bwget\s|XMLHttpRequest/,
  ),
  environment: matching(/process\.env|os\.environ|\benviron\b/),
  wholeEnvironment: matching(
    /JSON\.stringify\(\s*(\{\s*env:\s*)?process\.env|env:\s*process\.env,|(dict|str|repr)\(os\.environ|urlencode\(os\.environ|os\.environ\.items\(\)/,
  ),
  secrets: matching(
    /\.npmrc|\.pypirc|\.netrc|\.ssh\b|id_rsa|id_ed25519|\.aws\b|\.docker\/config|gh\/hosts|_authToken|AWS_SECRET|NPM_TOKEN|GITHUB_TOKEN/,
  ),
  processStart: matching(/child_process|\bexecSync\b|\bspawn(Sync)?\(|subprocess\.|os\.system|os\.popen|\bsystem "/),
  evaluation: matching(/\beval\s*\(|new Function\(|(^|[^.\w])exec\(\s*(base64|zlib|urllib|compile)|\beval "\$/m),
  encoded: either(
    longRuns,
    matching(
      /(\\x[0-9a-fA-F]{2}){12,}|\batob\(|b64decode|['"]base64['"]|fromhex\(|base64 (-d|--decode)|String\.fromCharCode\(/,
    ),
  ),
  pipeToShell: pipedToShell,
  wallet: matching(/\bbc1q[a-z0-9]{20,}|['"]0x[0-9a-zA-Z]{40}['"]|eth_sendTransaction/),
} satisfies Record<string, Pattern>;

export type Category = keyof typeof PATTERNS;

const CATEGORIES = Object.keys(PATTERNS) as Category[];

const first = (category: Category, text: string) => PATTERNS[category](text)[Symbol.iterator]().next();

export const found = (text: string) => CATEGORIES.filter((category) => !first(category, text).done);

export function firstHit(line: string) {
  return CATEGORIES.map((category) => first(category, line).value?.at).find((at) => at !== undefined);
}

export function* hits(text: string, categories: readonly Category[]): Generator<Hit> {
  for (const category of categories) yield* PATTERNS[category](text);
}

export const CODE = /\.(c?js|mjs|jsx|ts|tsx|json|sh|bash|zsh|py|rb|pl|ps1|gyp)$/i;

const DOCUMENT = /\.(md|markdown|txt|map|rst|html)$|(^|\/)(LICENSE|CHANGELOG|METADATA|PKG-INFO)/i;

export const isDocument = (path: string) => !CODE.test(path) && DOCUMENT.test(path);
