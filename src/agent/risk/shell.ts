export type Word = {
  text: string;
  isDynamic: boolean;
  isPattern: boolean;
  isTilde?: boolean;
  isSplit?: boolean;
  could?: Could;
  inner: Simple[];
};

export type Could = { values: Word[]; mayBeEmpty: boolean; isComplete: boolean; isTooMany: boolean };

export type Simple = {
  words: Word[];
  outputs: Word[];
  overwritten: Word[];
  inputs: string[];
  isVerbatimInput: boolean;
  isFed: boolean;
  reads: Word[];
  ends: string[];
  upstream: Simple[];
  subshells: number[];
  isOpening?: boolean;
};

export type Script = { commands: Simple[]; broken: string | undefined };

type Heredoc = { delimiter: string; isExpanded: boolean; owner: Simple };

const OPERATORS = ["&&", "||", "|&", ";;", "|", ";", "&", "(", ")", "\n"];
const REDIRECTS = ["&>>", "<<<", "<<-", "&>", ">>", ">|", ">&", "<<", "<>", "<&", ">", "<"];
const OVERWRITING = new Set([">", ">|", "&>"]);
const BLANK = /[ \t\r]/;
const UNQUOTED_TILDE = /^([A-Za-z_]\w*\+?=)?~(\/|$|[ \t\r\n;&|()<>])/;
const META = /[ \t\r\n;&|()<>]/;

const MOST_WORDS = 1000;
export const MOST_NESTED = 100;

const BRACES: Record<string, string> = { "{": "\uE000", ",": "\uE001", "}": "\uE002" };
const INNERMOST = /\uE000([^\uE000\uE002]*)\uE002/;

const literally = (text: string) => text.replaceAll("\uE000", "{").replaceAll("\uE001", ",").replaceAll("\uE002", "}");

function alternatives(body: string) {
  if (body.includes("\uE001")) return body.split("\uE001");
  const [, from, to] = /^(-?\d+)\.\.(-?\d+)$/.exec(body) ?? [];
  if (from === undefined) return "literal";
  const length = Math.abs(Number(to) - Number(from)) + 1;
  if (length > MOST_WORDS) return "too many";
  const step = Number(to) < Number(from) ? -1 : 1;
  return Array.from({ length }, (_, at) => String(Number(from) + at * step));
}

function expandBraces(text: string) {
  const waiting = [text];
  const expanded: string[] = [];
  while (waiting.length > 0) {
    const one = waiting.pop()!;
    const found = INNERMOST.exec(one);
    if (!found) {
      expanded.push(literally(one));
      continue;
    }
    const [whole, body] = found;
    const head = one.slice(0, found.index);
    const tail = one.slice(found.index + whole.length);
    const options = alternatives(body!);
    if (options === "too many") return undefined;
    if (options === "literal") waiting.push(`${head}{${literally(body!)}}${tail}`);
    else if (waiting.length + expanded.length + options.length > MOST_WORDS) return undefined;
    else waiting.push(...options.map((option) => `${head}${option}${tail}`).reverse());
  }
  return expanded;
}

class TooDeep extends Error {
  override message = "commands nested too deeply";
}

export function readScript(text: string): Script {
  const heredocs: Heredoc[] = [];
  let at = 0;
  let broken: string | undefined;
  let subshellCount = 0;
  let nesting = 0;

  function until(close: string, cause: string) {
    const end = text.indexOf(close, at);
    if (end < 0) {
      broken ??= cause;
      const rest = text.slice(at);
      at = text.length;
      return rest;
    }
    const inside = text.slice(at, end);
    at = end + close.length;
    return inside;
  }

  function isArithmetic(from: number) {
    let depth = 0;
    for (let ahead = from; ahead < text.length; ahead++) {
      if (text[ahead] === "(") depth++;
      else if (text[ahead] === ")" && --depth === 1) return text[ahead + 1] === ")";
    }
    return true;
  }

  function arithmetic() {
    const start = at;
    let depth = 0;
    for (; at < text.length; at++) {
      if (text[at] === "(") depth++;
      else if (text[at] === ")" && --depth === 0) return text.slice(start, ++at);
    }
    broken ??= "an unclosed bracket";
    return text.slice(start);
  }

  function nested(into: Word, inner: Script, shown: string) {
    broken ??= inner.broken;
    if (inner.commands[0]) inner.commands[0].isOpening = true;
    into.inner.push(...inner.commands);
    into.text += shown;
    into.isDynamic = true;
  }

  function substitution(into: Word, opener: string) {
    at += opener.length;
    const start = at;
    if (++nesting > MOST_NESTED) throw new TooDeep();
    const commands = script(true);
    nesting--;
    nested(into, { commands, broken: undefined }, `${opener}${text.slice(start, at)}`);
  }

  function backticks(into: Word) {
    at++;
    const inside = until("`", "an unclosed backtick");
    nested(into, readScript(inside), `$(${inside})`);
  }

  function dollar(into: Word) {
    if (text.startsWith("$((", at) && isArithmetic(at + 1)) {
      at++;
      into.text += `$${arithmetic()}`;
      into.isDynamic = true;
    } else if (text[at + 1] === "(") substitution(into, "$(");
    else if (text[at + 1] === "{") {
      at += 2;
      into.text += `\${${until("}", "an unclosed bracket")}}`;
      into.isDynamic = true;
    } else {
      const [name] = /^\$([A-Za-z_]\w*|[0-9@*#?$!-])?/.exec(text.slice(at))!;
      into.text += name;
      into.isDynamic ||= name.length > 1;
      at += name.length;
    }
  }

  function doubleQuoted(into: Word) {
    at++;
    while (at < text.length) {
      const char = text[at]!;
      if (char === '"') return void at++;
      if (char === "\\" && /["\\$`\n]/.test(text[at + 1] ?? "")) {
        into.text += text[at + 1] === "\n" ? "" : text[at + 1];
        at += 2;
      } else if (char === "$") dollar(into);
      else if (char === "`") backticks(into);
      else {
        into.text += char;
        at++;
      }
    }
    broken ??= "an unclosed quote";
  }

  function substitutionsIn(body: string) {
    const word: Word = { text: "", isDynamic: false, isPattern: false, inner: [] };
    const before = { text, at };
    text = body;
    for (at = 0; at < text.length;) {
      if (text[at] === "\\") at += 2;
      else if (text[at] === "$") dollar(word);
      else if (text[at] === "`") backticks(word);
      else at++;
    }
    ({ text, at } = before);
    return word;
  }

  function readBodies() {
    for (const { delimiter, isExpanded, owner } of heredocs.splice(0)) {
      const lines: string[] = [];
      while (at < text.length) {
        const newline = text.indexOf("\n", at);
        const end = newline < 0 ? text.length : newline;
        const line = text.slice(at, end);
        at = end + 1;
        if (line.trim() === delimiter) break;
        lines.push(line);
      }
      const body = lines.join("\n");
      owner.inputs.push(body);
      const expanded = isExpanded ? substitutionsIn(body) : undefined;
      if (expanded?.inner.length) owner.words.push({ ...expanded, text: "<<" });
    }
  }

  function script(isSubstitution: boolean): Simple[] {
    const commands: Simple[] = [];
    const subshells: number[] = [];
    let cases = 0;
    let word: Word | undefined;
    let wordAt = 0;
    let redirect: string | undefined;

    const empty = (upstream: Simple[] = []): Simple => ({
      words: [],
      outputs: [],
      overwritten: [],
      inputs: [],
      isVerbatimInput: false,
      isFed: false,
      reads: [],
      ends: [],
      upstream,
      subshells: [...subshells],
    });
    let current = empty();

    const open = () => {
      if (!word) wordAt = at;
      return (word ??= { text: "", isDynamic: false, isPattern: false, inner: [] });
    };

    function redirected(target: Word, operator: string) {
      if (operator === "<<<") {
        current.inputs.push(target.text);
        current.isVerbatimInput ||= !target.isDynamic;
      } else if (operator.startsWith("<<")) {
        const isExpanded = !/["'\\]/.test(text.slice(wordAt, at));
        current.isVerbatimInput ||= !isExpanded;
        heredocs.push({ delimiter: target.text, isExpanded, owner: current });
      } else if (operator === "<") {
        current.isFed = true;
        current.reads.push(target);
      } else if (operator.includes(">") && !(operator.endsWith("&") && /^\d*-?$/.test(target.text))) {
        current.outputs.push(target);
        if (OVERWRITING.has(operator) || operator === ">&") current.overwritten.push(target);
      }
    }

    function endWord() {
      if (!word) return;
      if (UNQUOTED_TILDE.test(text.slice(wordAt, at + 1))) word.isTilde = true;
      const expanded = expandBraces(word.text);
      const words = expanded
        ? expanded.map((one) => ({ ...word!, text: one }))
        : [{ ...word, text: literally(word.text), isDynamic: true }];
      if (redirect !== undefined) redirected(words[0]!, redirect);
      else {
        if (current.words.length === 0 && word.text === "case") cases++;
        if (current.words.length === 0 && word.text === "esac") cases--;
        current.words.push(...words);
      }
      redirect = undefined;
      word = undefined;
    }

    function endCommand(operator: string) {
      endWord();
      const isPipe = operator === "|" || operator === "|&";
      const isEmpty = current.words.length === 0 && current.outputs.length === 0 && current.reads.length === 0;
      if (operator === "\n" && isEmpty && current.upstream.length > 0) return;
      if (!isEmpty) commands.push(current);
      if (operator) commands.at(-1)?.ends.push(operator);
      const source = isEmpty ? commands.at(-1) : current;
      const carried = operator === "(" ? current.upstream : [];
      current = empty(isPipe && source ? [...source.upstream, source] : carried);
    }

    while (at < text.length) {
      const char = text[at]!;
      const rest = text.slice(at, at + 3);
      const redirection = REDIRECTS.find((one) => rest.startsWith(one));
      if (char === "\\") {
        if (text[at + 1] !== "\n") open().text += text[at + 1] ?? "";
        at += 2;
      } else if (char === "'") {
        const into = open();
        at++;
        into.text += until("'", "an unclosed quote");
      } else if (char === '"') doubleQuoted(open());
      else if (char === "$" && text[at + 1] === "'") {
        const into = open();
        at += 2;
        into.text += until("'", "an unclosed quote");
      } else if (char === "$") {
        const into = open();
        into.isSplit = true;
        dollar(into);
      } else if (char === "`") backticks(open());
      else if ((char === "<" || char === ">") && text[at + 1] === "(") substitution(open(), `${char}(`);
      else if (char === "#" && !word) {
        while (at < text.length && text[at] !== "\n") at++;
      } else if (BLANK.test(char)) {
        endWord();
        at++;
      } else if (!word && current.words.length === 0 && text.startsWith("((", at) && isArithmetic(at)) {
        arithmetic();
        current.words.push({ text: ":", isDynamic: false, isPattern: false, inner: [] });
      } else if (redirection) {
        if (word && /^\d+$/.test(word.text)) word = undefined;
        endWord();
        redirect = redirection;
        at += redirection.length;
      } else if (META.test(char)) {
        const operator = OPERATORS.find((one) => rest.startsWith(one))!;
        endCommand(operator);
        at += operator.length;
        if (operator === "\n") readBodies();
        if (operator === "(") {
          if (subshells.length >= MOST_NESTED) throw new TooDeep();
          subshells.push(++subshellCount);
          current = empty(current.upstream);
        } else if (operator === ")" && cases <= 0) {
          if (subshells.length === 0 && isSubstitution) return commands;
          subshells.pop();
          current = empty();
        }
      } else {
        const into = open();
        into.text += BRACES[char] ?? char;
        into.isPattern ||= /[*?[]/.test(char);
        at++;
      }
    }
    endCommand("\n");
    if (isSubstitution) broken ??= "an unclosed bracket";
    return commands;
  }

  const commands = script(false);
  return { commands, broken };
}
