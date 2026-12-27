import { testedClassifiers } from "~test/support/judge.ts";
import { fauxAssistantMessage, type FauxResponseFactory } from "@earendil-works/pi-ai/providers/faux";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { runCli } from "~/kernel.ts";
import { HOST_FLAG } from "~/tasks/start-host.ts";
import { alpha } from "~test/support/providers.ts";
import { ARCHIVE } from "~test/support/releases.ts";

const report: FauxResponseFactory = ({ messages }) => {
  const content = messages.findLast((message) => message.role === "user")?.content;
  const last = typeof content === "string" ? content : content?.map((block) => "text" in block && block.text).join("");
  return fauxAssistantMessage(`seen: ${last}`);
};

if (process.argv.includes(HOST_FLAG)) appendFileSync(join(process.env.SLASH_HOME!, "host-pids"), `${process.pid}\n`);

alpha.setResponses(Array.from({ length: 20 }, () => report));

process.exitCode = await runCli({
  argv: process.argv.slice(2),
  providers: [alpha.provider],
  testedClassifiers,
  defaultModel: { provider: "alpha", modelId: "small" },
  release: ARCHIVE,
});
