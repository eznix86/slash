import { expect, test } from "bun:test";
import { plainReport } from "~/console/plain-report.ts";

test("a command on a machine names the machine when it starts, stops and fails", () => {
  const lines: string[] = [];
  const report = plainReport((text) => lines.push(text));
  const call = { id: "1", name: "bash", args: { command: "uptime", machine: "web1" } };
  report.tool({ ...call, state: "running" });
  report.tool({ ...call, state: "stopped" });
  report.tool({ ...call, state: "failed", reason: "no answer" });
  expect(lines).toEqual(["tool bash on web1 · uptime\n", "bash on web1 stopped\n", "bash on web1 failed: no answer\n"]);
});
