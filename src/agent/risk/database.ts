import type { Invocation } from "~/agent/risk/invocations.ts";
import { commandLine } from "~/agent/risk/publishes.ts";
import { has } from "~/agent/risk/words.ts";

const DATABASE_CLIENTS = /^(psql|mysql|mariadb|sqlite3|mongosh|mongo|clickhouse-client|cockroach|duckdb|sqlcmd)$/;
const MIGRATORS =
  /^(php|artisan|sail|rails|rake|bundle|prisma|npm|pnpm|yarn|bun|make|just|composer|symfony|console|python[\d.]*|manage\.py|flask|knex|sequelize|sequelize-cli|typeorm|drizzle-kit|diesel|sqlx|goose|migrate|mix|dotnet)$/;
const DROPS = /\b(drop\s+(database|table|schema|collection)|truncate\s+(table\s+)?\w|dropDatabase|\.drop\(\))/i;
const RESETS =
  /(^|[ :])(migrate:(fresh|refresh|reset)|db:(wipe|drop|reset)|migrate reset|manage\.py flush|db push .*--(force-reset|accept-data-loss))\b/;

const WIPES_DOCUMENTS = /\.delete(Many|One)\s*\(/;

const emptiesATable = (sql: string) =>
  sql.split(";").some((statement) => /\bdelete\s+from\s/i.test(statement) && !/\bwhere\b/i.test(statement));

export function database(invocation: Invocation) {
  const { program, args, inputs, upstream } = invocation;
  const line = commandLine(invocation);
  if (program === "dropdb" || (program === "mysqladmin" && has(args, "drop"))) return true;
  if (DATABASE_CLIENTS.test(program)) {
    const sources = [line, ...inputs, ...upstream.map((words) => words.join(" "))];
    if (program.startsWith("mongo") && sources.some((source) => WIPES_DOCUMENTS.test(source))) return true;
    return DROPS.test(sources.join("\n")) || sources.some(emptiesATable);
  }
  if (program === "redis-cli") return /\b(flushall|flushdb)\b/i.test(line);
  return MIGRATORS.test(program) && RESETS.test(line);
}
