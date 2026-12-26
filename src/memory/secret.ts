const SHAPES = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(sk|rk)[-_][A-Za-z0-9_-]{16,}/,
  /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/,
  /\b(github_pat|glpat|xox[abprs])[-_][A-Za-z0-9_-]{16,}/,
  /\bnpm_[A-Za-z0-9]{36}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bAIza[0-9A-Za-z_-]{30,}/,
  /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]+\./,
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@$]+@/i,
  /\bbearer\s+(?=[A-Za-z._~+/-]*\d)[A-Za-z0-9._~+/-]{16,}/i,
];

const NAMED_VALUE = /(?:password|passwd|passphrase|pwd|secret|token|api[ _-]?key)s?["']?\s*(=|:|\bis\b)\s*["']?(\S+)/gi;
const REFERENCE = /^([$~./<]|[A-Z][A-Z0-9]*_[A-Z0-9_]+\b|[^/]*\/)/;
const PLAIN_NUMBER = /^\d[\d.,_]*["'`;:)\]]*$/;
const LONG_RUN = /[A-Za-z0-9+=]{32,}/g;

export function looksSecret(text: string) {
  return SHAPES.some((shape) => shape.test(text)) || namesAValue(text) || hasRandomRun(text);
}

function namesAValue(text: string) {
  return [...text.matchAll(NAMED_VALUE)].some(([, sign, value = ""]) => {
    if (REFERENCE.test(value) || PLAIN_NUMBER.test(value) || value.length < 6) return false;
    return sign === "=" || /[0-9!@#%^&*]/.test(value);
  });
}

function hasRandomRun(text: string) {
  return (text.match(LONG_RUN) ?? []).some(
    (run) => /[a-z]/.test(run) && /[A-Z]/.test(run) && (run.match(/\d/g)?.length ?? 0) >= 3,
  );
}
