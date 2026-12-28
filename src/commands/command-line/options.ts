import { Command } from "commander";
import { COMMAND_NAME } from "~/config/name.ts";

export type Flags = {
  words: string[];
  interactive?: boolean;
  new?: boolean;
  background?: boolean;
  session?: string;
  model?: string;
  once?: boolean;
  help?: boolean;
  version?: boolean;
};

export function readFlags(argv: string[]): Flags {
  const parser = optionsParser().parse(argv, { from: "user" });
  return { ...parser.opts<Omit<Flags, "words">>(), words: parser.args };
}

export function optionsParser() {
  return new Command(COMMAND_NAME)
    .exitOverride()
    .configureOutput({ writeOut: () => {}, writeErr: () => {} })
    .argument("[words...]")
    .helpOption(false)
    .option("-i, --interactive", "chat: ask again after each answer")
    .option("-b, --background", "run in the background, then see tasks")
    .option("--new", "start a new session")
    .option("--session <id>", "use this session for this run")
    .option("--model <id>", "use this model once, as id or provider/id")
    .option("--once", "run once, even when chat by default is on")
    .option("-h, --help", "show this help")
    .option("-v, --version", "show the version")
    .passThroughOptions()
    .action(() => {});
}

export function optionLength(text: string) {
  const [flag] = text.split("=", 1);
  const option = optionsParser().options.find((known) => known.short === flag || known.long === flag);
  if (!option) return 0;
  return option.required && flag === text ? 2 : 1;
}
