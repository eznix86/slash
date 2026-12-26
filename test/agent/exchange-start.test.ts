import { expect, test } from "bun:test";
import type { EntryRecord } from "@earendil-works/pi-durable";
import { exchangeStart } from "~/agent/exchange-start.ts";

let id = 0;
const entry = (kind: string, message: object) => ({ id: ++id, kind, model: [message] }) as unknown as EntryRecord;
const asked = () => entry("pi.user", { role: "user" });
const said = (stopReason: string) => entry("pi.assistant", { role: "assistant", stopReason });

test("the exchange starts at the question, not at a message that steered it", () => {
  const entries = [asked(), said("stop"), asked(), said("toolUse"), asked()];
  expect(exchangeStart(entries)).toEqual(2);
});

test("a failed attempt does not end an exchange, and a stopped run does", () => {
  expect(exchangeStart([asked(), said("error"), asked()])).toEqual(0);
  expect(exchangeStart([asked(), said("aborted"), asked()])).toEqual(2);
});
