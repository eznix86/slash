import { expect, test } from "bun:test";
import { siteRuling } from "~/sandbox/sites.ts";

const entry = (value: string) => ({ value, written: value, file: "sandbox.json" });
const ruled = (allow: string[], deny: string[], host: string) =>
  siteRuling({ allow: allow.map(entry), deny: deny.map(entry) }, host).kind;

test.each([
  ["example.com", "example.com", "allowed"],
  ["example.com", "EXAMPLE.com.", "allowed"],
  ["Example.COM.", "example.com", "allowed"],
  ["example.com", "a.example.com", "open"],
  ["*.example.com", "a.example.com", "allowed"],
  ["*.example.com", "a.b.example.com.", "allowed"],
  ["*.example.com", "example.com", "open"],
  ["*.example.com", "evil-example.com", "open"],
  ["*.example.com", "example.com.evil.net", "open"],
])("%s for %s is %s", (rule, host, kind) => {
  expect(ruled([rule], [], host)).toBe(kind as "open");
});

test("deny wins over allow, and * denies every site", () => {
  expect(ruled(["a.example.com"], ["*.example.com"], "a.example.com")).toBe("denied");
  expect(ruled(["a.test"], ["*"], "a.test")).toBe("denied");
});

test.each([
  ["127.0.0.1", "2130706433"],
  ["127.0.0.1", "0177.0.0.1"],
  ["127.0.0.1", "0x7f.0.0.1"],
  ["127.0.0.1", "127.1"],
  ["127.0.0.1", "::ffff:127.0.0.1"],
  ["127.0.0.1", "[::ffff:7f00:1]"],
  ["0x7f000001", "127.0.0.1"],
  ["::1", "[::1]"],
  ["[::1]", "0:0:0:0:0:0:0:1"],
  ["xn--bcher-kva.example", "BÜCHER.example."],
  ["bücher.example", "xn--bcher-kva.example"],
  ["*.bücher.example", "a.xn--bcher-kva.example"],
])("%s also denies %s", (rule, host) => {
  expect(ruled([], [rule], host)).toBe("denied");
});
