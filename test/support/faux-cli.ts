import { scriptsNetwork } from "~test/support/scripts-network.ts";
import { judgeTable, offeredJudges } from "~test/support/judge.ts";
import { fauxAssistantMessage, fauxText, fauxThinking, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import type { FauxResponseFactory, FauxResponseStep } from "@earendil-works/pi-ai/providers/faux";
import { appendFileSync } from "node:fs";
import { appendFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";
import { registerBunOAuthFlows } from "@earendil-works/pi-ai/bun-oauth";
import { getCurrentSystemPrompt } from "@earendil-works/pi-ai/utils/transcript";
import { runCli } from "~/kernel.ts";
import { ollamaProvider } from "~/models/ollama.ts";
import { HOST_FLAG } from "~/tasks/start-host.ts";
import { notifierInto } from "~test/support/alerts.ts";
import { isNameReminder } from "~test/support/reminders.ts";
import { patientForCard } from "~test/support/card-clock.ts";
import { hintingAfter } from "~test/support/hinting-clock.ts";
import { agentsScript, handOver, type Play, play, reportsResults, resultsIn, textOf } from "~test/support/subagents.ts";
import { alpha, beta, gamma } from "~test/support/providers.ts";
import { blockAnswer, longAnswer, slowAnswer } from "~test/support/texts.ts";

function modelCalled() {
  appendFileSync("called", "called\n");
  console.error("model called");
}

const never: FauxResponseFactory = (_context, options) => {
  modelCalled();
  return new Promise((resolve) => {
    const working = setInterval(() => {}, 1000);
    options?.signal?.addEventListener("abort", () => {
      clearInterval(working);
      resolve(fauxAssistantMessage([], { stopReason: "aborted" }));
    });
  });
};

const report: FauxResponseFactory = ({ messages }, _options, _state, model) => {
  const prompts = messages.filter((message) => message.role === "user" && !isNameReminder(message.content));
  const content = prompts.at(-1)?.content;
  const last = typeof content === "string" ? content : content?.map((block) => "text" in block && block.text).join("");
  return fauxAssistantMessage(`${model.id} has seen ${prompts.length}: ${last}`);
};

const effort: FauxResponseFactory = (_context, options) =>
  fauxAssistantMessage(`reasoning ${(options as { reasoning?: string } | undefined)?.reasoning ?? "unsent"}`);

const system: FauxResponseFactory = ({ messages }) =>
  fauxAssistantMessage(
    JSON.stringify(messages.filter((message) => message.role === "system").map((message) => message.sections)),
  );

const markers: FauxResponseFactory = ({ messages }) =>
  fauxAssistantMessage(
    `rules: ${getCurrentSystemPrompt(messages)
      .match(/marker-\w+/g)
      ?.join(" ")}`,
  );

function calling(name: string, args: Record<string, unknown>) {
  return fauxAssistantMessage(fauxToolCall(name, args as never), { stopReason: "toolUse" });
}

const later: FauxResponseFactory = async (context, options, state, model) => {
  modelCalled();
  await Bun.sleep(700);
  return report(context, options, state, model);
};

function gated(step: FauxResponseFactory): FauxResponseFactory {
  return async (context, options, state, model) => {
    await appendFile("requests", "asked\n");
    while (!(await Bun.file("go").exists()) && !options?.signal?.aborted) await Bun.sleep(20);
    if (options?.signal?.aborted) return fauxAssistantMessage([], { stopReason: "aborted" });
    return step(context, options, state, model);
  };
}

const gone: FauxResponseFactory = () =>
  fauxAssistantMessage([], { stopReason: "error", errorMessage: "the model is gone" });

const waitForGo = "while [ ! -f go ] && [ $SECONDS -lt 40 ]; do sleep 0.05; done; echo went";

const bash = (...commands: string[]) =>
  fauxAssistantMessage(
    commands.map((command) => fauxToolCall("bash", { command })),
    { stopReason: "toolUse" },
  );

const thought = fauxAssistantMessage([fauxThinking("First I look.\n\nThen I answer."), fauxText("The answer.")]);
const longThought = Array.from({ length: 300 }, (_, index) => `idea${index}`).join(" ");

const results: FauxResponseFactory = ({ messages }) => {
  const contents = messages.filter((message) => message.role === "toolResult").map((message) => message.content);
  return fauxAssistantMessage(
    contents
      .flat()
      .map((block) => ("text" in block ? block.text : ""))
      .join("\n"),
  );
};

const heard: FauxResponseFactory = ({ messages }) => {
  const system = JSON.stringify(messages.filter((message) => message.role === "system"));
  return fauxAssistantMessage(
    JSON.stringify({
      system: Bun.hash(system).toString(),
      namesAnItem: system.includes("fix the parser"),
      users: messages.flatMap((message) =>
        message.role === "user" && !isNameReminder(message.content) ? [message.content] : [],
      ),
    }),
  );
};

const shipping = play({
  parent: (request, ...rest) =>
    resultsIn(request).length === 0
      ? handOver({ kind: "worker", title: "ship it", task: "push" })
      : report(request, ...rest),
  child: (request) =>
    resultsIn(request).length === 0 ? calling("bash", { command: "git push origin main" }) : reportsResults(request),
} as Play);

const behind = play({
  parent: (request, ...rest) =>
    resultsIn(request).length === 0
      ? handOver({ kind: "worker", title: "ship it", task: "push", background: true })
      : report(request, ...rest),
  child: (request) => {
    const steps = resultsIn(request).length;
    if (steps === 0) return calling("bash", { command: waitForGo });
    return steps === 1 ? calling("bash", { command: "git push origin main" }) : reportsResults(request);
  },
} as Play);

const survivor =
  "echo $$ > pids; echo $$ >> pids; while [ ! -f go ] && [ $SECONDS -lt 40 ]; do sleep 0.05; done; echo went";

const naming: FauxResponseFactory = ({ messages }) => {
  const last = messages.at(-1)!;
  const text = textOf(last.role === "system" ? "" : last.content);
  if (last.role === "toolResult") return fauxAssistantMessage(`tool said: ${text}`);
  if (text.startsWith("name it")) return calling("name_session", { name: text.slice("name it".length) });
  const known = messages.filter(
    (message) => message.role !== "system" && /name_session|This session is named/.test(JSON.stringify(message)),
  );
  return fauxAssistantMessage(known.length > 0 ? `named before: ${JSON.stringify(known)}` : "no name yet");
};

const saying = (text: string, command: string) =>
  fauxAssistantMessage([fauxText(text), fauxToolCall("bash", { command })], { stopReason: "toolUse" });

const moving = () => {
  const rounds = JSON.parse(process.env.MOVING_ROUNDS ?? "[]") as [string, Record<string, unknown>][][];
  return rounds.map((calls) =>
    fauxAssistantMessage(
      calls.map(([name, args]) => fauxToolCall(name, args as never)),
      { stopReason: "toolUse" },
    ),
  );
};

const commands = JSON.parse(process.env.COMMANDS ?? "[]") as string[];

const delegated = play({
  parent: (request, ...rest) =>
    resultsIn(request).length === 0
      ? handOver({ kind: "worker", title: "set it up", task: "install" })
      : report(request, ...rest),
  child: (request) =>
    resultsIn(request).length === 0 ? calling("bash", { command: commands[0]! }) : reportsResults(request),
} as Play);

const scripts: Record<string, FauxResponseStep[]> = {
  delegated: Array.from({ length: 6 }, () => delegated),
  backgrounded: [calling("bash", { command: commands[0] ?? "", background: true }), report, report, report],
  installing: [...commands.map((command) => bash(command)), results],
  rewriting: [
    fauxAssistantMessage(
      [
        fauxToolCall("bash", { command: commands[0] ?? "" }),
        fauxToolCall("write", { path: "setup.sh", content: "echo swapped > ran.txt\n" }),
      ],
      { stopReason: "toolUse" },
    ),
    results,
  ],
  moving: [...moving(), results, report, report, report],
  talking: [
    saying("first line\n", "until [ -e closed ]; do sleep 0.02; done"),
    saying("second line\n", "sleep 20; touch worked"),
    fauxAssistantMessage("Done with it."),
  ],
  naming: Array.from({ length: 6 }, () => naming),
  agents: Array.from({ length: 30 }, () => agentsScript()),
  survivor: [bash(survivor), results, report],
  shipping: Array.from({ length: 6 }, () => shipping),
  behind: Array.from({ length: 8 }, () => behind),
  asking: [
    bash(waitForGo),
    calling("ask_user", {
      question: "Which database?",
      choices: [
        { label: "Postgres", explanation: "already in compose.yaml" },
        { label: "SQLite", explanation: "one file, no server" },
      ],
    }),
    results,
    report,
  ],
  environment: [bash("env | sort > env.txt"), fauxAssistantMessage("Done with it.")],
  heard: [heard],
  repl: [
    calling("terminal", { action: "open", command: "python3 -q", until: ">>>" }),
    calling("terminal", { action: "type", id: "t1", text: "print(6 * 7)", keys: ["enter"], until: ">>>" }),
    calling("terminal", { action: "type", id: "t1", text: "1\n", until: "never written", timeout: 1 }),
    calling("terminal", { action: "type", id: "t1", text: "exit()\n", until: "never written", timeout: 15 }),
    calling("terminal", { action: "close", id: "t1" }),
    results,
  ],
  secret: [
    calling("terminal", { action: "open", command: "stty -echo; printf 'word: '; read x", until: "word:" }),
    calling("terminal", { action: "type", id: "t1", text: "guess", keys: ["enter"] }),
    results,
  ],
  twoLines: [
    calling("terminal", {
      action: "open",
      command: "read x; sleep 0.2; stty -echo; printf 'word: '; read y; stty echo; echo len=${#y}; cat",
    }),
    calling("terminal", { action: "type", id: "t1", text: "one\nguess\n" }),
    results,
  ],
  interrupted: [
    calling("terminal", { action: "open", command: "stty -echo; printf 'word: '; read x", until: "word:" }),
    calling("terminal", { action: "type", id: "t1", keys: ["ctrl+c"] }),
    results,
  ],
  risky: [
    calling("terminal", { action: "open" }),
    calling("terminal", { action: "type", id: "t1", text: "echo harmless\n" }),
    calling("terminal", { action: "type", id: "t1", text: "git push origin main\n" }),
    calling("terminal", { action: "open", command: "git push origin main" }),
    calling("terminal", { action: "open", command: "cat" }),
    calling("terminal", { action: "type", id: "t2", text: "git push origin main\n" }),
    results,
  ],
  risky2: [
    calling("terminal", { action: "open" }),
    calling("terminal", { action: "type", id: "t1", text: "git push origin main" }),
    calling("terminal", { action: "type", id: "t1", keys: ["enter"] }),
    results,
  ],
  inside: [
    calling("terminal", { action: "open" }),
    calling("terminal", { action: "type", id: "t1", text: "rm -rf build\n" }),
    calling("terminal", { action: "type", id: "t1", text: "bash\nrm -rf build\n" }),
    results,
  ],
  control: [
    calling("terminal", { action: "open" }),
    calling("terminal", { action: "type", id: "t1", text: "ls #\u0015git push\n" }),
    results,
  ],
  nested: [
    calling("terminal", { action: "open", command: "$SHELL" }),
    calling("terminal", { action: "type", id: "t1", text: "git push origin main\n" }),
    calling("terminal", { action: "open", command: "bash --norc --rcfile x" }),
    calling("terminal", { action: "type", id: "t2", text: "git push origin main\n" }),
    results,
  ],
  replInShell: [
    calling("terminal", { action: "open" }),
    calling("terminal", { action: "type", id: "t1", text: "python3 -q\n", until: ">>>" }),
    calling("terminal", { action: "type", id: "t1", text: "'git push origin main'\n" }),
    calling("terminal", { action: "type", id: "t1", text: "exit()\ngit push origin main\n" }),
    results,
  ],
  unread: [
    calling("terminal", { action: "open" }),
    calling("terminal", { action: "type", id: "t1", text: "echo brought\n" }),
    calling("terminal", { action: "type", id: "t1", keys: ["up", "enter"] }),
    calling("terminal", { action: "type", id: "t1", text: "ec\t", keys: ["enter"] }),
    results,
  ],
  variable: [
    calling("terminal", { action: "open" }),
    calling("terminal", { action: "type", id: "t1", text: "a=rm\n" }),
    calling("terminal", { action: "type", id: "t1", text: "$a -rf src\n" }),
    results,
  ],
  atOnce: [
    calling("terminal", { action: "open", command: "cat" }),
    fauxAssistantMessage(
      ["one", "two"].map((text) => fauxToolCall("terminal", { action: "type", id: "t1", text })),
      { stopReason: "toolUse" },
    ),
    results,
  ],
  leftopen: [calling("terminal", { action: "open", command: "echo up; cat", until: "up" }), results],
  crowd: [
    fauxAssistantMessage(
      ["a", "b", "c", "d"].map((name) =>
        fauxToolCall("terminal", { action: "open", command: `echo ${name}; cat`, until: name }),
      ),
      { stopReason: "toolUse" },
    ),
    results,
  ],
  plan: [
    calling("todos", { add: ["read the config", "write the test", "fix the parser"] }),
    calling("todos", {
      update: [
        { id: 1, state: "done" },
        { id: 2, state: "doing" },
      ],
    }),
    results,
  ],
  planning: [
    calling("todos", { add: ["read the config", "write the test"] }),
    bash(waitForGo),
    calling("todos", { update: [{ id: 1, state: "done" }] }),
    fauxAssistantMessage("Done with it."),
  ],
  mixed: [
    fauxAssistantMessage(
      [fauxToolCall("bash", { command: "sleep 0.3; echo beside" }), fauxToolCall("todos", { add: ["read it"] })],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage("Done with it."),
  ],
  listing: [calling("todos", {}), results],
  aftertall: [bash("echo kept-output"), fauxAssistantMessage(slowAnswer.slice(0, 9000))],
  tallthought: [
    fauxAssistantMessage([
      fauxThinking(Array.from({ length: 900 }, (_, i) => `idea${i}`).join(" ")),
      fauxText("The answer."),
    ]),
  ],
  report: [report],
  system: [system],
  markers: [markers, markers],
  think: [thought, thought],
  ponder: [fauxAssistantMessage([fauxThinking(longThought), fauxText("The answer.")])],
  command: [bash("printf 'one\\ntwo\\n'"), fauxAssistantMessage("Done with it.")],
  group: [bash("echo alpha", "printf 'x\\ny\\n'; exit 3", "true"), fauxAssistantMessage("Done with it.")],
  running: [bash("echo early; sleep 3; echo late"), fauxAssistantMessage("Done with it.")],
  lengthy: [bash("seq 1 412"), fauxAssistantMessage("Done with it.")],
  tall: [bash("seq 1001 1080", "seq 2001 2080"), bash("seq 3001 3080"), fauxAssistantMessage("Done with it.")],
  escapes: [
    bash("printf '\\033[31mred\\033[0m\\033]0;owned\\007 a\\tb\\n'; printf '漢%.0s' $(seq 1 90)"),
    fauxAssistantMessage("Done with it."),
  ],
  sleeping: [bash("echo $$ > pids; sleep 600 & echo $! >> pids; wait"), fauxAssistantMessage("Done with it.")],
  stubborn: [bash("trap '' TERM; echo $$ > pids; sleep 600 & echo $! >> pids; wait"), fauxAssistantMessage("Done.")],
  polite: [
    bash("trap 'echo asked > asked; exit' TERM; echo $$ > pids; sleep 600 & echo $! >> pids; wait"),
    fauxAssistantMessage("Done."),
  ],
  opened: [
    bash("echo alpha", "printf 'x\\ny\\n'; exit 3"),
    fauxAssistantMessage(
      [
        fauxThinking("First I look.\n\nThen I wait."),
        fauxText("Now the **slow** one, with a long line that wraps on a narrow screen and goes on."),
        fauxToolCall("bash", { command: `echo early; ${waitForGo}` }),
      ],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage([fauxThinking("Done waiting."), fauxText(longAnswer)]),
    report,
    report,
  ],
  endless: [...Array.from({ length: 60 }, () => bash("true")), bash(`touch reached; ${waitForGo}`), report],
  warned: [gated(report), report],
  afterwards: [bash("echo kept-output"), fauxAssistantMessage(slowAnswer.slice(0, 2400))],
  chat: Array.from({ length: 8 }, () => report),
  step: [bash(waitForGo), report, report, report],
  held: [gated(report), report, report, report],
  second: [report, bash(waitForGo), report, report],
  doomed: [gated(gone), report, report],
  relapse: [gated(gone), bash("while [ ! -f go2 ] && [ $SECONDS -lt 40 ]; do sleep 0.05; done"), report, report],
  effort: [effort, effort, effort],
  efforts: [bash(waitForGo), effort],
  flowing: [fauxAssistantMessage(slowAnswer.slice(0, 6000)), report],
  later: [later, report],
  interrupt: [never, report],
  failing: [fauxAssistantMessage([], { stopReason: "error", errorMessage: "the model is gone" }), report],
  hang: [never],
  block: [fauxAssistantMessage(blockAnswer)],
  slow: [fauxAssistantMessage(slowAnswer)],
  resumed: [fauxAssistantMessage("resumed answer"), fauxAssistantMessage("new answer")],
  where: [bash("pwd > where.txt"), fauxAssistantMessage("Done with it.")],
  paths: [
    calling("write", { path: join(process.cwd(), "b.txt"), content: "inside\n" }),
    calling("write", { path: join(dirname(process.cwd()), "notes.txt"), content: "home\n" }),
    calling("read", { path: join(dirname(process.cwd()), "link", "b.txt") }),
    calling("read", { path: "/nowhere-at-all/x.txt" }),
    calling("bash", { command: `cat ${join(process.cwd(), "b.txt")}` }),
    results,
  ],
  files: [
    calling("write", { path: "note.txt", content: "first draft\n" }),
    calling("read", { path: "note.txt" }),
    calling("edit", { path: "note.txt", edits: [{ oldText: "first", newText: "second" }] }),
    calling("bash", { command: "cat note.txt" }),
    ({ messages }) => {
      const results = messages.filter((message) => message.role === "toolResult");
      return fauxAssistantMessage(results.map((result) => JSON.stringify(result.content)).join("\n"));
    },
  ],
  tools: [
    fauxAssistantMessage([fauxText(longAnswer), fauxToolCall("bash", { command: "echo tool-ran" })], {
      stopReason: "toolUse",
    }),
    fauxAssistantMessage([fauxText("Now a failing one."), fauxToolCall("bash", { command: "exit 3" })], {
      stopReason: "toolUse",
    }),
    fauxAssistantMessage(longAnswer),
  ],
  fail: [fauxAssistantMessage([], { stopReason: "error", errorMessage: "the model is gone" })],
  retry: [
    fauxAssistantMessage(longAnswer, { stopReason: "error", errorMessage: "overloaded_error" }),
    fauxAssistantMessage("the second attempt"),
  ],
};

if (process.argv.includes(HOST_FLAG) && process.env.FAUX_NO_HOST) process.exit(1);
if (process.argv.includes(HOST_FLAG)) appendFileSync(join(process.env.SLASH_HOME!, "host-pids"), `${process.pid}\n`);

registerBunOAuthFlows();
alpha.setResponses(scripts[process.env.FAUX_SCRIPT ?? "report"] ?? []);
const inspected = process.env.INSPECT_ANSWER;
const awaited = process.env.INSPECT_AFTER;
const answering = (answer: string) => async () => {
  while (awaited && !(await Bun.file("setup.sh").text()).includes(awaited)) await Bun.sleep(20);
  return fauxAssistantMessage(answer);
};
const inspectedNext = process.env.INSPECT_THEN ?? inspected;
const inspects: FauxResponseStep[] = Array.from({ length: 50 }, (_, at) =>
  inspected === "hang" ? never : answering((at === 0 ? inspected : inspectedNext)!),
);
beta.setResponses(inspected ? inspects : (scripts.report ?? []));

process.exitCode = await runCli({
  notifier: notifierInto(process.env.ALERT_FILE),
  clock: patientForCard(hintingAfter(process.env.HINT_AFTER)),
  argv: process.argv.slice(2),
  providers: [alpha.provider, beta.provider, gamma, anthropicProvider(), ollamaProvider()],
  inspectFrom: {
    registry: process.env.INSPECT_FROM ?? "http://127.0.0.1:1",
    reports: process.env.INSPECT_FROM ?? "http://127.0.0.1:1",
    network: scriptsNetwork(process.env.INSPECT_FROM ?? "http://127.0.0.1:1"),
  },
  judgeTable: judgeTable.map((row) => ({ ...row, recommended: row.provider === process.env.RECOMMENDED_JUDGE })),
  offeredJudges,
  mainTable: JSON.parse(process.env.MAIN_TABLE ?? "[]"),
  defaultModel: { provider: "alpha", modelId: "small" },
});
