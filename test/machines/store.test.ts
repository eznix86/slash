import { expect, test } from "bun:test";
import { checkedMachine } from "~/machines/store.ts";

test.each([
  [{ host: `${"a".repeat(255)}b` }, "at most 255 characters"],
  [{ host: "web1", name: "n".repeat(256) }, "at most 255 characters"],
  [{ host: "web1", folder: `/${"f".repeat(255)}` }, "at most 255 characters"],
  [{ host: "web1", folder: "/srv\n/tmp" }, "no control characters"],
  [{ host: "eve\u001b[41m@alpha" }, "no control characters"],
])("a machine that a form cannot show as it is, is refused", (machine, reason) => {
  expect(() => checkedMachine(machine)).toThrow(reason);
});
