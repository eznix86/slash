import { expect, test } from "bun:test";
import { newestFor } from "~/updates/version.ts";

const released = ["0.1.0-rc.2", "0.1.0", "0.2.0-rc.0", "0.1.0-rc.10", "0.1.0-rc.9"];

test("a finished version is offered finished versions only", () => {
  expect(newestFor("0.0.9", released)).toBe("0.1.0");
  expect(newestFor("0.1.0", ["0.2.0-rc.0"])).toBeUndefined();
});

test("a candidate is offered the newest of candidates and finished versions", () => {
  expect(newestFor("0.1.0-rc.1", released)).toBe("0.2.0-rc.0");
  expect(newestFor("0.1.0-rc.1", ["0.1.0-rc.9", "0.1.0-rc.10"])).toBe("0.1.0-rc.10");
  expect(newestFor("0.1.0-rc.1", ["0.1.0-rc.9", "0.1.0"])).toBe("0.1.0");
});
