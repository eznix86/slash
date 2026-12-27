import { expect, test } from "bun:test";
import { isPlainRead } from "~/agent/questions/plain-read.ts";

test.each([
  "ls -la src",
  "cat package.json | head -20",
  "git status && git log --oneline -15",
  "git diff --stat HEAD~1 -- src",
  "grep -rn 'TODO' src test",
  'rg -n --glob="*.ts" price src',
  "rg -nA3 price; file README.md",
])("%s is a plain read", (command) => {
  expect(isPlainRead(command)).toBe(true);
});

test.each([
  "git diff {--output=a,HEAD}",
  "rg {--pre=./x.sh,foo}",
  'git log --o"utput"=a',
  "git diff '--output=a'",
  "git diff --output a",
  "git diff --ext-diff",
  "git show --textconv HEAD",
  "git -c core.pager=./x.sh log",
  "rg --pre ./x.sh foo",
  "rg --hostname-bin=./x.sh foo",
  "rg -z foo",
  "file -C -m magic",
  "cat $(./x.sh)",
  "cat `./x.sh`",
  "cat <(./x.sh)",
  "cat a > b",
  "cat \\--x",
  "ls & ./x.sh",
  "ls\n./x.sh",
  "cat 'a",
])("%j is not a plain read", (command) => {
  expect(isPlainRead(command)).toBe(false);
});

test.each(["file --comp -m magic", "file -m magic -C", "file --co -m magic"])("%s is not a plain read", (command) => {
  expect(isPlainRead(command)).toBe(false);
});

test.each([
  "docker ps -a",
  "docker images --digests",
  "docker logs --tail 50 web",
  "docker compose ps",
  "docker compose logs -f --tail=20 web",
  "kubectl get pods -A",
  "kubectl get deploy,svc -n shop -o wide",
  "kubectl describe pod web-1 --namespace=shop",
  "kubectl logs -f web-1 -c app --since 5m | grep error",
])("%s is a plain read", (command) => {
  expect(isPlainRead(command)).toBe(true);
});

test.each([
  "docker rm web",
  "docker compose up",
  "docker -H ssh://box ps",
  "docker inspect web",
  "kubectl delete pod web",
  "kubectl get secret",
  "kubectl get secrets -A",
  "kubectl get Secrets",
  "kubectl get secret/db -o yaml",
  "kubectl get pods,secrets",
  "kubectl get secrets.v1. -o json",
  "kubectl get 'secret' db",
  "kubectl get -n shop secret db",
  "kubectl describe secret db",
  "kubectl logs secret/db",
  "kubectl get se?rets",
  "kubectl get sec*",
  "kubectl get -f db.yaml -o yaml",
  "kubectl get --raw /api/v1/namespaces/shop/configmaps",
  "kubectl get -k deploy",
  "kubectl get pods -o go-template-file=key",
  "kubectl get pods -ojsonpath-file=key",
  "kubectl get pods --kubeconfig=./k",
  "kubectl get pods --server https://elsewhere",
])("%j is not a plain read", (command) => {
  expect(isPlainRead(command)).toBe(false);
});
