import { valuedBy } from "~/agent/risk/flags.ts";
import type { Invocation } from "~/agent/risk/invocations.ts";
import { afterFlags, has, texts } from "~/agent/risk/words.ts";

const PUBLISHING = [
  /^(npm|pnpm|yarn|bun) (publish|unpublish|deprecate)\b/,
  /^(cargo|poetry|uv|flit|hatch) publish\b/,
  /^gem push\b/,
  /^twine upload\b/,
  /^dotnet nuget push\b/,
  /^(mvn|gradle|gradlew) (.* )?(deploy|publish)\b/,
  /^(docker|podman) (push|buildx .*--push)\b/,
  /^(docker|podman) (compose push|build .*--push)\b/,
  /^gh release (create|delete|upload|edit)\b/,
  /^gh pr merge\b/,
  /^gh repo (create|delete|archive|edit|rename)\b/,
  /^gh workflow run\b/,
  /^(vercel|netlify|fly|flyctl|wrangler|firebase|serverless|sls|cdk|sam|amplify|railway|heroku|kamal|eb|dep|fab) (.* )?(deploy|publish|destroy|up)\b/,
  /^(cap|capistrano) (.* )?deploy\b/,
  /^vercel( --prod| --yes)*$/,
  /^vercel .*--prod\b/,
  /^(npm|pnpm|yarn|bun) (run )?[\w:-]*(deploy|release|publish)[\w:-]*/,
  /^(make|just|task|composer|rake|mise run) (.* )?[\w:-]*(deploy|release|publish)[\w:-]*/,
  /^(deploy|release|publish)[\w-]*(\.\w+)?( |$)/,
  /^(goreleaser release|semantic-release|changeset publish|git-release)\b/,
];

export const commandLine = ({ program, args }: Invocation) => [program, ...texts(args)].join(" ");

function commandLines(invocation: Invocation) {
  const { program, args } = invocation;
  const from = (at: number) => [program, ...texts(args.slice(at))].join(" ");
  const bare = args.findIndex((word) => !/^[-+]/.test(word.text));
  const inWorkspace = commandLine(invocation).replace(/^yarn workspace \S+/, "yarn");
  return [commandLine(invocation), inWorkspace, from(Math.max(0, bare)), from(afterFlags(args, valuedBy(program)))];
}

export function publishes(invocation: Invocation) {
  if (has(invocation.args, "--dry-run", "--help", "-h")) return false;
  return commandLines(invocation).some((line) => PUBLISHING.some((pattern) => pattern.test(line)));
}
