import { logsIn, sshCall } from "~/agent/risk/ssh.ts";
import { valuedBy } from "~/agent/risk/flags.ts";
import type { Invocation } from "~/agent/risk/invocations.ts";
import { isSink } from "~/agent/risk/place.ts";
import type { Word } from "~/agent/risk/shell.ts";
import { afterFlags, texts, valueOf } from "~/agent/risk/words.ts";

const CHANGING = {
  kubectl:
    /^(apply|create|delete|patch|replace|edit|scale|autoscale|drain|cordon|uncordon|taint|label|annotate|set|run|expose|cp|rollout (restart|undo|pause|resume))\b/,
  helm: /^(install|upgrade|uninstall|delete|rollback|push)\b/,
  terraform: /^(apply|destroy|import|taint|untaint|state (rm|mv|push)|workspace delete|force-unlock)\b/,
  tofu: /^(apply|destroy|import|taint|untaint|state (rm|mv|push)|workspace delete|force-unlock)\b/,
  terragrunt: /^(apply|destroy|import|run-all (apply|destroy))\b/,
  pulumi: /^(up|destroy|import|cancel|stack rm)\b/,
  aws: /^(?!logs (start|stop)-query\b)(s3 (rm|mv|rb|sync|cp .* s3:)|[\w-]+ (delete|terminate|create|put|update|run|start|stop|modify|reboot|deregister)[\w-]*)/,
  gcloud: /\b(delete|create|update|deploy|reset|stop|start)\b/,
  az: /\b(delete|create|update|deploy|stop|start)\b/,
  "ansible-playbook": /^(?!.*--(check|syntax-check|list))/,
} satisfies Record<string, RegExp>;

const PRODUCTION = /(^|[^a-z])(prod|production)($|[^a-z])/i;
const REMOTE_PROGRAMS =
  /^(ssh|autossh|scp|sftp|rsync|cap|ansible|fly|flyctl|vercel|netlify|heroku|kamal|dep|fab|eb|wrangler|doctl|psql|mysql|mariadb|mongosh|mongo|redis-cli|pg_dump|pg_restore)$/;
const SENDS = /^(-[A-Za-z]*[dFT]|--data.*|--form.*|--upload-file|-X(POST|PUT|PATCH|DELETE)|POST|PUT|PATCH|DELETE)$/;

const CONTAINER_HOSTS = /^(docker|podman)(-compose)?$/;

function containerHost(program: string, args: Word[], around: string[]) {
  const global = args.slice(0, afterFlags(args, valuedBy(program)));
  const chosen = valueOf(global, "-c", "--context", "-H", "--host", "--connection", "--url");
  return [...texts(chosen), ...around.filter((word) => /^(DOCKER|CONTAINER)_(HOST|CONTEXT|CONNECTION)=/.test(word))];
}

const READERS = /^(ls|cat|tail|head|grep|df|ps|uptime|journalctl|cd|echo)$/;
const JOURNAL_WRITES =
  /^--(vacuum-|rotate|flush|sync|relinquish|smart-relinquish|setup-keys|update-catalog|cursor-file)/;
const PULLS_SETTINGS = /^env (pull|ls)\b/;

const onlyReads = ({ program, args, outputs }: Invocation) =>
  READERS.test(program) &&
  outputs.every((word) => isSink(word.text)) &&
  !args.some((word) => JOURNAL_WRITES.test(word.text));

function reachesProduction(invocation: Invocation) {
  const { program, args, inputs, around, isRemote } = invocation;
  const named = (words: string[]) => words.some((word) => PRODUCTION.test(word));
  if (isRemote && around.some(logsIn) && onlyReads(invocation)) return false;
  if (isRemote && named(around)) return true;
  if (program === "vercel" && PULLS_SETTINGS.test(texts(args).join(" "))) return false;
  if (CONTAINER_HOSTS.test(program)) return named(containerHost(program, args, around));
  if (program === "curl") return args.some((word) => SENDS.test(word.text)) && named(texts(args));
  if (!REMOTE_PROGRAMS.test(program) && !Object.hasOwn(CHANGING, program)) return false;
  if (!logsIn(program)) return named([...around, ...texts(args)]);
  const { before, command } = sshCall(program, args);
  const runsACommand = texts(command).join("").trim() !== "" || inputs.length > 0;
  return !runsACommand && named([...around, ...texts(before)]);
}

const deletesOnGitHub = ({ program, args }: Invocation) =>
  program === "gh" &&
  args[0]?.text === "api" &&
  (args.some((word) => /^-XDELETE$/i.test(word.text)) ||
    valueOf(args, "-X", "--method").some((word) => /^delete$/i.test(word.text)));

export function infrastructure(invocation: Invocation) {
  if (reachesProduction(invocation) || deletesOnGitHub(invocation)) return true;
  const { program, args } = invocation;
  if (!Object.hasOwn(CHANGING, program)) return false;
  if (args.some((word) => /^--dry-run(=(client|server))?$/.test(word.text))) return false;
  const verbs = texts(args.slice(afterFlags(args, valuedBy(program)))).join(" ");
  return CHANGING[program as keyof typeof CHANGING].test(verbs);
}
