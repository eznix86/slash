import { afterEach, expect, test } from "bun:test";
import { inspecting } from "~test/support/inspecting.ts";

let world: Awaited<ReturnType<typeof inspecting>> | undefined;
afterEach(() => world?.remove());

test.skipIf(!process.env.SLASH_REAL_REGISTRY)(
  "bun add of a small package against the real registry and reports",
  async () => {
    world = await inspecting();
    await world.write({ "package.json": { name: "app", version: "1.0.0" } });
    const start = performance.now();
    const result = await world.run("bun add is-odd", { registry: undefined, reports: undefined });
    console.log(JSON.stringify(result), `${((performance.now() - start) / 1000).toFixed(1)}s`);
    expect(result).toMatchObject({ kind: "safe", count: 2, read: 2, isReportMissing: false });
  },
  60_000,
);
