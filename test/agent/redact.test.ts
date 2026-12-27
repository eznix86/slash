import { expect, test } from "bun:test";
import { redactText } from "~/agent/questions/redact.ts";

test.each([
  ["curl https://me:made-up-pass@host.example/x", "curl https://me:<hidden>@host.example/x"],
  ["curl -H 'Authorization: Bearer made-up-value' x", "curl -H 'Authorization: Bearer <hidden>' x"],
  ["GITHUB_TOKEN=made-up gh pr list", "GITHUB_TOKEN=<hidden> gh pr list"],
  ['DB_PASSWORD="made up" ./migrate', "DB_PASSWORD=<hidden> ./migrate"],
  ["deploy --token made-up-value", "deploy --token <hidden>"],
  ["curl -u me:made-up host.example", "curl -u me:<hidden> host.example"],
  [`echo sk-${"a1".repeat(12)}`, "echo <hidden>"],
])("%s goes to a judge without its secret", (command, sent) => {
  expect(redactText(command)).toBe(sent);
});

test.each(["TOKEN=$(rm -rf data) x", "KEY=$HOME/key ./x", "git push https://host.example/x main"])(
  "%s goes to a judge as it is",
  (command) => {
    expect(redactText(command)).toBe(command);
  },
);

test.each([
  [`curl -d '{"user":"me","password":"made-up"}' x`, `curl -d '{"user":"me","password":"<hidden>"}' x`],
  [`curl -d "{\\"api_key\\":\\"made-up\\"}" x`, `curl -d "{\\"api_key\\":\\"<hidden>\\"}" x`],
  [`echo sk_live_${"a1".repeat(8)} rk_live_${"b2".repeat(8)} hf_${"c3".repeat(10)}`, "echo <hidden> <hidden> <hidden>"],
  ["curl -H 'Cookie: session=made-up' x", "curl -H 'Cookie: <hidden>' x"],
  ["curl -b session=made-up x", "curl -b session=<hidden> x"],
  ["mysql -u root -pmade-up shop", "mysql -u root -p<hidden> shop"],
  ["sshpass -p made-up ssh host", "sshpass -p <hidden> ssh host"],
])("%s goes to a judge without its secret", (command, sent) => {
  expect(redactText(command)).toBe(sent);
});

test.each([
  `X_KEY='git push --force'; sh -c "$X_KEY"`,
  "X_KEY=reboot; $X_KEY",
  'RUN_TOKEN=reboot && eval "$RUN_TOKEN"',
  'X_SECRET=reboot; echo "$X_SECRET" | sh',
])("%s goes to a judge as it is, because the value is run", (command) => {
  expect(redactText(command)).toBe(command);
});

test("a value that is only sent stays hidden", () => {
  expect(redactText('API_TOKEN=made-up; curl -H "X: $API_TOKEN" x')).toBe(
    'API_TOKEN=<hidden>; curl -H "X: $API_TOKEN" x',
  );
});
