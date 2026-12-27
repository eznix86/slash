import { fork, forget, isSameState, join, type Scope } from "~/agent/risk/scope.ts";
import { MOST_NESTED, type Simple } from "~/agent/risk/shell.ts";

export type Command =
  | { kind: "simple"; simple: Simple }
  | { kind: "group"; body: List }
  | { kind: "subshell"; body: List }
  | { kind: "if"; branches: { condition: List; body: List }[]; otherwise: List }
  | { kind: "loop"; condition: List; body: List }
  | { kind: "case"; head: Command; branches: List[]; hasDefault: boolean }
  | { kind: "function"; name: string; body: Command }
  | { kind: "array"; name: string };

type Item = { pipeline: Command[]; then: "&&" | "||" | "&" | ";" };

export type List = Item[];

type Token =
  | { kind: "operator"; text: string }
  | { kind: "keyword"; text: string }
  | { kind: "named"; name: string }
  | { kind: "simple"; simple: Simple };

const KEYWORDS = new Set(["if", "then", "elif", "else", "fi", "while", "until", "do", "done", "{", "}", "!", "esac"]);

function tokensOf(commands: Simple[]) {
  const tokens: Token[] = (commands[0]?.subshells ?? []).map(() => ({ kind: "operator", text: "(" }));
  for (const command of commands) {
    let { words } = command;
    if (words[0]?.text === "function" && words[1]) {
      tokens.push({ kind: "named", name: words[1].text });
      words = words.slice(2);
    }
    while (words[0] && KEYWORDS.has(words[0].text)) {
      tokens.push({ kind: "keyword", text: words[0].text });
      words = words.slice(1);
    }
    const isLeft = words.length > 0 || command.outputs.length > 0 || command.reads.length > 0;
    if (isLeft) tokens.push({ kind: "simple", simple: { ...command, words } });
    for (const text of command.ends) tokens.push({ kind: "operator", text });
  }
  return tokens;
}

export function parse(commands: Simple[]) {
  const tokens = tokensOf(commands);
  let at = 0;
  let nesting = 0;
  let isTooDeep = false;

  const isNext = (...texts: string[]) => {
    const token = tokens[at];
    return (token?.kind === "operator" || token?.kind === "keyword") && texts.includes(token.text);
  };
  const take = (...texts: string[]) => {
    const isTaken = isNext(...texts);
    if (isTaken) at++;
    return isTaken;
  };
  const skipLines = () => {
    while (take("\n"));
  };

  function list(...closers: string[]): List {
    const items: List = [];
    while (at < tokens.length && !isNext(...closers)) {
      if (
        take(";", "\n", ";;", "&", "&&", "||", "|", "|&", ")", "then", "elif", "else", "fi", "do", "done", "}", "esac")
      )
        continue;
      const pipeline = [command()];
      while (take("|", "|&")) {
        skipLines();
        pipeline.push(command());
      }
      const then = take("&&") ? "&&" : take("||") ? "||" : take("&") ? "&" : ";";
      if (then !== ";") skipLines();
      items.push({ pipeline, then });
    }
    return items;
  }

  function closed(closer: string, ...others: string[]) {
    const body = list(closer, ...others);
    take(closer);
    return body;
  }

  function command(): Command {
    if (nesting >= MOST_NESTED) {
      isTooDeep = true;
      const token = tokens[at++];
      return token?.kind === "simple" ? { kind: "simple", simple: token.simple } : { kind: "group", body: [] };
    }
    nesting++;
    const found = nested();
    nesting--;
    return found;
  }

  function nested(): Command {
    const token = tokens[at];
    if (!token) return { kind: "group", body: [] };
    if (token.kind === "simple") {
      at++;
      return simpleFrom(token.simple);
    }
    if (token.kind === "named") {
      at++;
      take("(");
      take(")");
      skipLines();
      return { kind: "function", name: token.name, body: command() };
    }
    at++;
    switch (token.text) {
      case "!":
        while (take("!"));
        return command();
      case "{":
        return redirected({ kind: "group", body: closed("}") });
      case "(":
        return redirected({ kind: "subshell", body: closed(")") });
      case "if":
        return redirected(conditional());
      case "while":
      case "until": {
        const condition = list("do", "done");
        take("do");
        return redirected({ kind: "loop", condition, body: closed("done") });
      }
      default:
        return { kind: "group", body: [] };
    }
  }

  function redirected(compound: Command): Command {
    const token = tokens[at];
    if (token?.kind !== "simple" || token.simple.words.length > 0) return compound;
    at++;
    const after: Command = { kind: "simple", simple: token.simple };
    return { kind: "group", body: [compound, after].map((one) => ({ pipeline: [one], then: ";" })) };
  }

  function conditional(): Command {
    const branches: { condition: List; body: List }[] = [];
    do {
      const condition = list("then", "fi");
      take("then");
      branches.push({ condition, body: list("elif", "else", "fi") });
    } while (take("elif"));
    const otherwise = take("else") ? list("fi") : [];
    take("fi");
    return { kind: "if", branches, otherwise };
  }

  function simpleFrom(simple: Simple): Command {
    const first = simple.words[0]?.text;
    const last = simple.words.at(-1)?.text;
    if (first === "for" || first === "select") return loopOver(simple);
    if (first === "case") return chosen(simple);
    const array = /^([A-Za-z_]\w*)\+?=$/.exec(last ?? "")?.[1];
    if (array !== undefined && isNext("(")) return { kind: "array", name: array };
    const following = tokens[at + 1];
    if (simple.words.length === 1 && isNext("(") && following?.kind === "operator" && following.text === ")") {
      at += 2;
      skipLines();
      return { kind: "function", name: first!, body: command() };
    }
    return { kind: "simple", simple };
  }

  function loopOver(header: Simple): Command {
    const condition: List = [{ pipeline: [{ kind: "simple", simple: header }], then: ";" }];
    const isCounting = isNext("(");
    while (take(";", "\n"));
    while (isCounting && !isNext("do", "{") && at < tokens.length) at++;
    if (!take("do", "{")) return { kind: "group", body: condition };
    const body = list("done", "}");
    take("done", "}");
    return redirected({ kind: "loop", condition, body });
  }

  function isCatchAll(from: number) {
    let isStar = false;
    for (let ahead = from; ahead < tokens.length; ahead++) {
      const token = tokens[ahead]!;
      if (token.kind === "simple") {
        const [word] = token.simple.words;
        isStar ||= word?.text === "*" && word.isPattern;
      } else if (token.kind !== "operator" || !["(", "|", "\n"].includes(token.text)) {
        return isStar && token.kind === "operator" && token.text === ")";
      }
    }
    return false;
  }

  function chosen(head: Simple): Command {
    const branches: List[] = [];
    const first = head.words.length > 3 ? head.words.at(-1) : undefined;
    let hasDefault = first?.text === "*" && first.isPattern;
    while (at < tokens.length && !take("esac")) {
      if (take(";", "\n", ";;")) continue;
      hasDefault ||= isCatchAll(at);
      branches.push(list(";;", "esac"));
    }
    return redirected({ kind: "case", head: { kind: "simple", simple: head }, branches, hasDefault });
  }

  return { list: list(), isTooDeep };
}

export type Reader = {
  run: (simple: Simple, scope: Scope) => void;
  define: (body: Command, scope: Scope) => void;
};

const DEEPEST_REPEATED_LOOP = 3;

export function walk(list: List, scope: Scope, reader: Reader) {
  for (let from = 0; from < list.length;) {
    let to = from;
    while (to < list.length - 1 && (list[to]!.then === "&&" || list[to]!.then === "||")) to++;
    const chain = list.slice(from, to + 1);
    walkChain(chain, chain.at(-1)!.then === "&" ? fork(scope) : scope, reader);
    from = to + 1;
  }
}

function walkChain([first, ...others]: List, scope: Scope, reader: Reader) {
  walkPipeline(first!.pipeline, scope, reader);
  if (others.length === 0) return;
  let succeeded = fork(scope);
  let failed = fork(scope);
  let joint = first!.then;
  for (const { pipeline, then } of others) {
    const next = fork(joint === "&&" ? succeeded : failed);
    walkPipeline(pipeline, next, reader);
    if (joint === "&&") {
      succeeded = next;
      join(failed, [failed, next]);
    } else {
      join(succeeded, [succeeded, next]);
      failed = next;
    }
    joint = then;
  }
  join(scope, [succeeded, failed]);
}

function walkPipeline(pipeline: Command[], scope: Scope, reader: Reader) {
  if (pipeline.length === 1) return walkCommand(pipeline[0]!, scope, reader);
  for (const command of pipeline) walkCommand(command, fork(scope), reader);
}

export function walkCommand(command: Command, scope: Scope, reader: Reader): void {
  switch (command.kind) {
    case "simple":
      return reader.run(command.simple, scope);
    case "group":
      return walk(command.body, scope, reader);
    case "subshell":
      return walk(command.body, fork(scope), reader);
    case "function":
      scope.functions.set(command.name, command.body);
      return reader.define(command.body, fork(scope));
    case "array":
      return forget(scope, command.name);
    case "if": {
      const ends = command.branches.map(({ condition, body }) => {
        walk(condition, scope, reader);
        const taken = fork(scope);
        walk(body, taken, reader);
        return taken;
      });
      walk(command.otherwise, scope, reader);
      return join(scope, [...ends, scope]);
    }
    case "case": {
      walkCommand(command.head, scope, reader);
      const ends = command.branches.map((branch) => {
        const taken = fork(scope);
        walk(branch, taken, reader);
        return taken;
      });
      return join(scope, command.hasDefault ? ends : [...ends, scope]);
    }
    case "loop":
      return walkLoop(command, scope, reader);
    default:
      return command satisfies never;
  }
}

function walkLoop({ condition, body }: { condition: List; body: List }, scope: Scope, reader: Reader) {
  walk(condition, scope, reader);
  const before = fork(scope);
  const once = () => {
    const pass = fork(scope);
    pass.loops++;
    walk(body, pass, reader);
    join(scope, [pass, scope]);
  };
  once();
  if (scope.loops < DEEPEST_REPEATED_LOOP && !isSameState(before, scope)) once();
}
