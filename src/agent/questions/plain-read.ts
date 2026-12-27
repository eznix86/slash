const WORD = /[ \t]*(?:(&&|\|\||[;|])|((?:--?[\w-]+=)?(?:'[^']*'|"[^"]*")|[^ \t'"&|;#][^ \t'"&|;]*)(?=[ \t&|;]|$))/y;

const UNREAD = /[\\$`{}()<>\n]/;

const ANY_FLAGS = new Set([
  "cat",
  "cd",
  "cut",
  "du",
  "df",
  "echo",
  "false",
  "file",
  "grep",
  "head",
  "ls",
  "pwd",
  "stat",
  "tail",
  "true",
  "wc",
  "which",
]);

const GIT_READS = new Set(["blame", "diff", "log", "ls-files", "rev-parse", "show", "status"]);

const GIT_FLAGS =
  /^(-[0-9]+|-[npUSGLMC][0-9]*|-[sbwz]|--|--(oneline|stat|numstat|shortstat|name-only|name-status|cached|staged|graph|all|porcelain|short|max-count|since|until|after|before|author|grep|format|pretty|unified|follow|reverse|no-color|color|abbrev-commit|abbrev-ref|abbrev|show-toplevel|git-dir|is-inside-work-tree|verify|others|modified|exclude-standard|no-index|merges|no-merges|decorate|first-parent|branch|word-diff|ignore-all-space|no-patch|patch))$/;

const RG_FLAGS =
  /^(-[nilwcvFoSsuHNqxUP.]*([ABCmd][0-9]*|[egtT].*)?|--|--(files|hidden|glob|iglob|type|type-not|line-number|no-line-number|ignore-case|smart-case|case-sensitive|fixed-strings|word-regexp|count|files-with-matches|files-without-match|only-matching|invert-match|no-ignore|max-count|max-depth|context|after-context|before-context|sort|no-heading|heading|with-filename|no-filename|color|stats|json|regexp|multiline|pcre2))$/;

const COMPILES = /^(-[^-]*C|--c)/;

const DOCKER_READS = new Set(["images", "logs", "ps"]);

const COMPOSE_READS = new Set(["logs", "ps"]);

const KUBE_READS = new Set(["describe", "get", "logs"]);

const KUBE_SWITCHES = /^(-A|--(all-namespaces|ignore-not-found|no-headers|show-kind|show-labels))$/;

const KUBE_VALUED = /^(-[nl]|--(context|field-selector|namespace|selector|sort-by))$/;

const LOG_SWITCHES = /^(-[fp]|--(all-containers|follow|prefix|previous|timestamps))$/;

const LOG_VALUED = /^(-c|--(container|limit-bytes|max-log-requests|since|since-time|tail))$/;

const KUBE_OUTPUT = /^(json|name|wide|yaml|(custom-columns|jsonpath)=.+)$/;

const EXPANDS = /^[^'"]*[*?[]/;

const unquoted = (word: string) => word.replace(/(['"])(.*)\1$/, "$2");

function isDockerRead([verb = "", next = ""]: string[]) {
  return verb === "compose" ? COMPOSE_READS.has(next) : DOCKER_READS.has(verb);
}

function isKubeRead([verb = "", ...rest]: string[]) {
  if (!KUBE_READS.has(verb) || rest.some((word) => EXPANDS.test(word) || /secret/i.test(word))) return false;
  const words = rest.map(unquoted);
  for (let at = 0; at < words.length; at++) {
    const word = words[at]!;
    if (!word.startsWith("-")) continue;
    const [, flag = word, inline] = /^(-[clno])=?(.+)$/.exec(word) ?? /^(--[^=]+)=(.*)$/.exec(word) ?? [];
    if (KUBE_SWITCHES.test(flag) || (verb === "logs" && LOG_SWITCHES.test(flag))) continue;
    const value = inline ?? words[++at];
    if (value === undefined) return false;
    if (flag === "-o" || flag === "--output" ? !KUBE_OUTPUT.test(value) : !isValued(flag, verb)) return false;
  }
  return true;
}

const isValued = (flag: string, verb: string) => KUBE_VALUED.test(flag) || (verb === "logs" && LOG_VALUED.test(flag));

const bare = (word: string) => word.replace(/^(['"])(.*)\1$/, "$2").replace(/=(['"]).*\1$/, "");

function isRead([program, ...args]: string[]) {
  if (program === undefined) return false;
  if (program === "docker") return isDockerRead(args);
  if (program === "kubectl") return isKubeRead(args);
  const flags = args
    .map(bare)
    .filter((word) => word.startsWith("-") && word !== "-")
    .map((word) => word.split("=")[0]!);
  if (program === "git") {
    const [verb] = args;
    return verb !== undefined && GIT_READS.has(verb) && flags.every((flag) => GIT_FLAGS.test(flag));
  }
  if (program === "rg") return flags.every((flag) => RG_FLAGS.test(flag));
  if (program === "file") return !flags.some((flag) => COMPILES.test(flag));
  return ANY_FLAGS.has(program);
}

function segmentsOf(line: string) {
  const segments: string[][] = [[]];
  WORD.lastIndex = 0;
  while (WORD.lastIndex < line.length) {
    const found = WORD.exec(line);
    if (!found) return undefined;
    const [, separator, word] = found;
    if (separator) segments.push([]);
    else segments.at(-1)!.push(word!);
  }
  return segments;
}

export function isPlainRead(command: string) {
  const line = command.trim();
  if (UNREAD.test(line)) return false;
  return segmentsOf(line)?.every(isRead) ?? false;
}
