import { isRecord } from "~/support/guards.ts";

const HIDDEN = "<hidden>";

const PLAIN_VALUE = /"[^"$`]*"|'[^'$`]*'|[^\s;&|<>"'$`]+/.source;

const SHAPES = [
  /\bsk-[\w-]{16,}/g,
  /\b[sr]k_(live|test)_\w{8,}/g,
  /\bhf_[A-Za-z0-9]{16,}/g,
  /\b(gh[pousr]_|github_pat_|glpat-|npm_|xox[abeprs]-)[\w-]{16,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[\w-]{30,}/g,
  /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{5,}/g,
];

const AFTER_A_NAME = [
  /(\b[a-z][\w+.-]*:\/\/[^\s/:@'"]*:)[^\s/@'"]+(?=@)/gi,
  /(\b(?:proxy-)?authorization\s*[:=]\s*(?:(?:bearer|basic|token|apikey)\s+)?)[^\s'"$`\\]+/gi,
  /(\b(?:x-api-key|api-key|x-auth-token|private-token)\s*:\s*)[^\s'"$`\\]+/gi,
  /(\b(?:set-)?cookie\s*:\s*)[^'"$`\\]+/gi,
  /((?:^|\s)(?:--cookie|-b)[= ]+['"]?[\w.-]+=)[^\s'"$`;]+/g,
  /(\\?["'][\w-]*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|cookie)[\w-]*\\?["']\s*:\s*\\?["'])[^"'\\$`]+/gi,
  new RegExp(`(--(?:password|token|secret|api-key|client-secret)[= ])(?:${PLAIN_VALUE})`, "gi"),
  new RegExp(`(\\b(?:mysql|mysqldump|mysqladmin|mariadb)\\b[^;&|\\n]*?\\s-p)(?:${PLAIN_VALUE})`, "g"),
  new RegExp(`(\\bsshpass\\s+-p\\s*)(?:${PLAIN_VALUE})`, "g"),
  /((?:^|\s)(?:-u|--user)[= ]?['"]?[^\s:'"]+:)[^\s'"$`]+/g,
];

const ASSIGNED = new RegExp(
  `(\\b(\\w*(?:token|secret|password|passwd|_pwd|api_?key|_key|credentials?)s?)=)(${PLAIN_VALUE})`,
  "gi",
);

function isRun(name: string, value: string, text: string) {
  const used = String.raw`\$\{?${name}\b`;
  if (!new RegExp(used).test(text)) return false;
  const asCommand = String.raw`(^|[;&|(\n]|\b(then|do|else|eval|exec|sudo|nohup|xargs|time)\s)\s*["']?${used}`;
  const byShell = String.raw`(\b(ba|z|da|k)?sh\s+-[a-z]*c[a-z]*|\beval)\s[^;&|]*${used}`;
  const piped = /\|\s*(ba|z|da|k)?sh\b/.test(text);
  return /\s/.test(value) || piped || new RegExp(`${asCommand}|${byShell}`).test(text);
}

export function redactText(text: string) {
  const assigned = text.replace(ASSIGNED, (written: string, before: string, name: string, value: string) =>
    isRun(name, value, text) ? written : `${before}${HIDDEN}`,
  );
  const named = AFTER_A_NAME.reduce((known, pattern) => known.replace(pattern, `$1${HIDDEN}`), assigned);
  return SHAPES.reduce((known, pattern) => known.replace(pattern, HIDDEN), named);
}

export function redacted(value: unknown): unknown {
  if (typeof value === "string") return redactText(value);
  if (Array.isArray(value)) return value.map(redacted);
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([name, inner]) => [redactText(name), redacted(inner)]));
}
