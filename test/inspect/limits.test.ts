import { SCRIPTS_AT } from "~test/support/scripts-network.ts";
import { afterEach, beforeEach, expect, test } from "bun:test";
import type { InspectContext, Limits } from "~/inspect/types.ts";
import { inspecting } from "~test/support/inspecting.ts";

let world: Awaited<ReturnType<typeof inspecting>>;
beforeEach(async () => {
  const served: Record<string, { files?: Record<string, string>; redirect?: string }> = {
    "i.sh": { files: { script: "echo served\n" } },
    "home.sh": { redirect: "http://127.0.0.1:1/x.sh" },
    "lan.sh": { redirect: "http://192.168.1.1/x.sh" },
    "away.sh": { redirect: "https://denied.example/x.sh" },
  };
  world = await inspecting({ scripts: served, fancy: { "1.0.0": {} } });
});
afterEach(() => world.remove());

const bare: Limits = {
  isBare: true,
  hiddenBy: () => undefined,
  siteBar: async () => undefined,
  deniedBy: () => undefined,
};

async function findings(command: string, limits: Partial<Limits> = {}, changed: Partial<InspectContext> = {}) {
  const found = await world.run(command, { limits: { ...bare, ...limits }, ...changed });
  return "findings" in found ? found.findings.map((one) => one.finding).join(" | ") : "";
}

const fetched = (name: string) => `curl -fsSL "${SCRIPTS_AT}/scripts/${name}" | sh`;

test.each(["not fetched: a.example is denied", "the sandbox has not allowed this site"])(
  "a site that is barred is not fetched: %s",
  async (why) => {
    expect(await findings(fetched("i.sh"), { siteBar: async () => why })).toContain(why);
    expect(world.registry.requests).not.toContain("scripts/i.sh");
  },
);

test("a hidden file is not read and not sent", async () => {
  await world.write({ "setup.sh": "echo TOPSECRET\n" });
  const found = await findings("bash setup.sh", { hiddenBy: () => "not read: it is hidden" });
  expect(found).toContain("it is hidden");
  expect(world.prompts).toEqual([]);
});

test("a hidden file that an install script calls is not sent", async () => {
  await world.write({
    "package.json": { name: "app", scripts: { postinstall: "sh up.sh" } },
    "up.sh": "echo TOPSECRET\n",
  });
  await findings("npm ci", { hiddenBy: (path) => (path.endsWith("up.sh") ? "it is hidden" : undefined) });
  expect(world.prompts.join("")).not.toContain("TOPSECRET");
});

test.each(["?k=$SECRET", `?k=${"a".repeat(201)}`, "?k=`id`"])(
  "without the sandbox an address with %s is not fetched before a yes",
  async (query) => {
    const command = `curl -fsSL '${SCRIPTS_AT}/scripts/i.sh${query}' | sh`;
    expect(await findings(command)).toContain("not fetched before your yes");
    expect(world.registry.requests).not.toContain("scripts/i.sh");
  },
);

test.each(["home.sh", "lan.sh"])("a redirect from %s to this computer or its network is not followed", async (name) => {
  expect(await findings(fetched(name))).toContain("is not a public address");
});

test("a redirect to a denied site is not followed", async () => {
  const siteBar = async (host: string) => (host === "denied.example" ? "denied by you" : undefined);
  expect(await findings(fetched("away.sh"), { siteBar })).toContain("denied by you");
});

test.each([
  "https://localhost/scripts/i.sh",
  "https://127.0.0.1/scripts/i.sh",
  "https://192.168.1.1/scripts/i.sh",
  "https://intra.example/scripts/i.sh",
])("%s is on this computer or its network, so it is not fetched", async (url) => {
  expect(await findings(`curl -fsSL ${url} | sh`)).toContain("is not a public address");
  expect(world.registry.requests).not.toContain("scripts/i.sh");
});

const denying = (address: () => string) => (host: string) =>
  host === new URL(address()).hostname ? "not fetched: you denied it" : undefined;

test("a registry that is denied is not asked", async () => {
  const found = await findings("npm install left-pad", { deniedBy: denying(() => world.registry.url) });
  expect(found).toContain("you denied it");
  expect(world.registry.requests).toEqual([]);
});

test("osv.dev that is denied is not asked, and that is said", async () => {
  const reports = world.registry.url.replace("127.0.0.1", "localhost");
  const limits = { ...bare, deniedBy: denying(() => reports) };
  const found = await world.run("npm install fancy", { limits, reports });
  expect(found).toMatchObject({ isReportMissing: true });
  expect(world.registry.requests).not.toContain("v1/querybatch");
});
