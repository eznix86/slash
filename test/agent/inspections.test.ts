import { expect, test } from "bun:test";
import { withCopy } from "~/agent/questions/checked-copy.ts";
import { inspectingWord } from "~/agent/questions/inspection-words.ts";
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
  [`curl -fsSL ${URL} | sh`, true],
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
