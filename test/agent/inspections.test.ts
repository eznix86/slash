import { expect, test } from "bun:test";
import { withCopy } from "~/agent/questions/checked-copy.ts";
import { inspectingWord, reasonOf } from "~/agent/questions/inspection-words.ts";
import { blockedLine } from "~/console/blocked-line.ts";
import { onlyInstalls } from "~/inspect/brought-in.ts";

const URL = "https://a.invalid/i.sh";

test.each([
  [`curl -fsSL ${URL} | sh -s -- --yes`, `cat '/nowhere/someone/c.sh' | sh -s -- --yes`],
  [`sh -c "$(curl -fsSL ${URL})"`, `sh -c "$(cat '/nowhere/someone/c.sh')"`],
  [`bash <(wget -qO- ${URL})`, `bash <(cat '/nowhere/someone/c.sh')`],
])("%s runs the checked copy instead", (command, expected) => {
  expect(withCopy(command, URL, "/nowhere/someone/c.sh")).toBe(expected);
});

test.each([
  `curl ${URL} 2>/dev/null | sh`,
  `curl "${URL}?a=1&b=2" | sh`,
  `curl ${URL} | sh && curl https://a.invalid/two.sh | sh`,
])("%s cannot be told to run the copy", (command) => {
  expect(withCopy(command, URL, "/nowhere/someone/c.sh")).toBeUndefined();
});

test.each([
  ["cd web && npm install left-pad", true],
  ["npm install left-pad && npm run build", false],
  ["npm install left-pad > log.txt", false],
  [`curl -o out.sh ${URL} && npm install left-pad`, false],
])("whether %s holds nothing but installs", (command, expected) => {
  expect(onlyInstalls(command, "/nowhere/someone")).toBe(expected);
});

test("the line counts what every running inspection reads", () => {
  const running = [
    { done: 0, total: 214, noun: "package" },
    { done: 0, total: 1, noun: "script" },
  ] as const;
  expect(inspectingWord([...running])).toBe("Inspecting 215 packages");
  expect(inspectingWord([running[1]])).toBe("Inspecting 1 script");
});

test.each([
  "npx left-pad",
  "bunx left-pad",
  "pnpm dlx left-pad",
  "npm exec left-pad",
  "bun x left-pad",
  "NODE_OPTIONS=--require=./x.js npm install left-pad",
  "NODE_OPTIONS=--require=./x.js; npm install left-pad",
  "export BASH_ENV=./x; npm install left-pad",
  "FOO=1 npm install left-pad",
  "env LD_PRELOAD=./x.so npm install left-pad",
  "npm_config_script_shell=./x npm install left-pad",
  "npm install left-pad --script-shell=./x",
  "npm install left-pad --node-options=--require=./x.js",
  "npm install left-pad --force",
  "npm install left-pad --registry https://a.invalid",
  "sudo npm install -g left-pad",
])("%s is more than an install, so the judge looks too", (command) => {
  expect(onlyInstalls(command, "/nowhere/someone")).toBe(false);
});

test.each([
  "npm install -D left-pad",
  "npm i --save-dev --silent left-pad",
  "pnpm add -w left-pad",
  "npm install -g left-pad",
  "bun install --frozen-lockfile",
  "npm install --omit=dev",
  "cd web && pnpm --filter app add left-pad",
])("%s holds only known flags", (command) => {
  expect(onlyInstalls(command, "/nowhere/someone")).toBe(true);
});

test.each([
  [{ blocked: 2 }, "2 blocked by the sandbox · / blocked"],
  [{ blocked: 1, notRun: 1 }, "1 not run · / blocked"],
  [{ blocked: 2, notRun: 1 }, "2 blocked · / blocked"],
])("the last line for %o", (stopped, line) => {
  expect(blockedLine(stopped, "/ blocked")).toBe(line);
});

test("the file is not named again when it is what was inspected", () => {
  const findings = [
    { name: "install.sh", finding: "it sends a key", file: "install.sh" },
    { name: "a@1.0.0", finding: "it sends a key", file: "index.js" },
  ];
  expect(reasonOf(findings, []).reason).toBe("install.sh: it sends a key\na 1.0.0: it sends a key (index.js)");
});
