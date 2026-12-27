import { valuedBy } from "~/agent/risk/flags.ts";
import type { Invocation } from "~/agent/risk/invocations.ts";
import type { Word } from "~/agent/risk/shell.ts";
import { afterFlags, literal, texts, valueOf } from "~/agent/risk/words.ts";
import { underHome } from "~/config/home.ts";

export type Grant = { key: string; covers: string; everywhere?: string };

const MESSAGE_FLAGS = {
  git: /^(-[a-zA-Z]*m|--message)(=|$)/,
  gh: /^(-b|-t|-n|--body|--title|--notes)(=|$)/,
} satisfies Record<string, RegExp>;

const PLAIN = /^[\w@%+=:,./~^{}-]+$/;

function withoutMessages(program: string, words: Word[]) {
  if (!Object.hasOwn(MESSAGE_FLAGS, program)) return words;
  if (program === "git" && !words.some((word) => /^(commit|tag|merge|stash|notes)$/.test(word.text))) return words;
  const flag = MESSAGE_FLAGS[program as keyof typeof MESSAGE_FLAGS];
  return words.map((word, at) => {
    if (flag.exec(words[at - 1]?.text ?? "")?.[2] === "") return literal("…");
    const joined = flag.exec(word.text);
    return joined?.[2] === "=" ? literal(`${joined[1]}=…`) : word;
  });
}

function known(word: Word, variables: ReadonlyMap<string, Word>): string | undefined {
  if (word.isPattern || word.text.includes("{}")) return undefined;
  if (!word.isDynamic || /^(\$\{?(HOME|PWD)\}?|\$\(pwd\))(\/[^$]*)?$/.test(word.text)) return word.text;
  const [whole, name, rest] = /^\$\{?([A-Za-z_]\w*)\}?(\/[^$]*)?$/.exec(word.text) ?? [];
  const value = whole === undefined ? undefined : variables.get(name!);
  return value && !value.isDynamic && !value.isPattern ? `${value.text}${rest ?? ""}` : undefined;
}

const quoted = (text: string) => (PLAIN.test(text) || text === "…" ? text : `'${text.replaceAll("\n", "↵")}'`);

const KUBE_READS = /^(get|describe|logs|top|explain|events|api-resources|api-versions|cluster-info|version)\b/;

function kubeReads({ program, args, around, isRemote }: Invocation): Grant | undefined {
  if (program !== "kubectl" || isRemote) return undefined;
  if (!KUBE_READS.test(texts(args.slice(afterFlags(args, valuedBy(program)))).join(" "))) return undefined;
  const ekconf = around.indexOf("ekconf");
  const wrapped = ekconf < 0 ? undefined : around.slice(ekconf + 2).find((word) => !word.startsWith("-"));
  const context = valueOf(args, "--context")[0]?.text ?? wrapped;
  if (context === undefined || context.includes("$")) return undefined;
  const elsewhere = texts(valueOf(args, "--kubeconfig", "--cluster"));
  const chosen = around.filter((word) => word.startsWith("KUBECONFIG="));
  return { key: JSON.stringify(["reads", context, elsewhere, chosen]), covers: `reads with kubectl on ${context}` };
}

export function grantFor(rule: string, invocation: Invocation, folder: string): Grant | undefined {
  const reads = rule === "infrastructure" ? kubeReads(invocation) : undefined;
  if (reads) return reads;
  const { program, line, after, outputs, inputs, cwd, variables, isFed } = invocation;
  if (cwd === undefined || isFed) return undefined;
  const words = withoutMessages(program, line).map((word) => known(word, variables));
  const written = outputs.map((word) => known(word, variables));
  const earlier = after.map((command) => command.map((word) => known(word, variables)));
  if ([...words, ...written, ...earlier.flat()].includes(undefined)) return undefined;
  const covers = [
    ...(words as string[]).map(quoted),
    ...(written as string[]).map((path) => `> ${quoted(path)}`),
    ...(inputs.length > 0 ? ["with the text above"] : []),
    ...earlier.map((command) => `after ${command.join(" ")}`),
    ...(cwd === folder ? [] : [`in ${underHome(cwd)}`]),
  ].join(" ");
  const keyed = (where: string) => JSON.stringify([rule, where, after.map(texts), words, written, inputs]);
  return { key: keyed(cwd), covers, everywhere: keyed(cwd === folder ? "." : cwd) };
}
