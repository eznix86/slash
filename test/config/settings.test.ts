import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openSettings } from "~/config/settings.ts";
import { tryLock } from "~/support/lock.ts";
import { finished } from "~test/support/project.ts";

const worker = join(import.meta.dir, "..", "support", "settings-worker.ts");

async function withSettings(use: (path: string, lockPath: string) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), "pi-settings-"));
  try {
    await use(join(directory, "settings.json"), join(directory, "settings.lock"));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test(
  "changes from two processes at once are both kept",
  () =>
    withSettings(async (path, lockPath) => {
      const workers = ["model", "chat"].map((writes) =>
        Bun.spawn([process.execPath, worker, path, lockPath, writes], { stdout: "pipe", stderr: "pipe" }),
      );
      try {
        for (const result of await Promise.all(workers.map(finished))) {
          expect(result).toEqual({ stdout: "", stderr: "", exitCode: 0 });
        }
      } finally {
        for (const child of workers) child.kill();
      }
    }),
  30_000,
);

test("a save waits while another process holds the lock", () =>
  withSettings(async (path, lockPath) => {
    const held = tryLock(lockPath)!;
    const saved = openSettings(path, lockPath).setOn("chat", true);
    await Bun.sleep(100);
    expect(await Bun.file(path).exists()).toBe(false);
    held[Symbol.dispose]();
    await saved;
    expect(await openSettings(path, lockPath).isOn("chat")).toBe(true);
  }));

test("a thinking level is saved for one model, and the other fields are kept", () =>
  withSettings(async (path, lockPath) => {
    await Bun.write(path, JSON.stringify({ showDetails: true, thinking: { "a/one": "low" } }));
    await openSettings(path, lockPath).saveThinking({ provider: "a", modelId: "two" }, "high");
    expect(await Bun.file(path).json()).toEqual({
      showDetails: true,
      thinking: { "a/one": "low", "a/two": "high" },
    });
  }));

test.each([{ thinking: "high" }, { thinking: ["high"] }, { thinking: { "a/one": 3 } }])(
  "%j is refused and left as it is",
  (stored) =>
    withSettings(async (path, lockPath) => {
      const text = JSON.stringify(stored);
      await Bun.write(path, text);
      await expect(openSettings(path, lockPath).thinkingLevels()).rejects.toThrow("settings.json");
      expect(await Bun.file(path).text()).toBe(text);
    }),
);

test("a key from a newer version stays when another one is saved", () =>
  withSettings(async (path, lockPath) => {
    await Bun.write(path, JSON.stringify({ costLimit: { daily: 3 } }));
    await openSettings(path, lockPath).setOn("chat", true);
    expect(await Bun.file(path).json()).toEqual({ costLimit: { daily: 3 }, chatByDefault: true });
  }));

test("a switch that was never set has the default of the table, and a removed model is unset", () =>
  withSettings(async (path, lockPath) => {
    const settings = openSettings(path, lockPath);
    expect([await settings.isOn("chat"), await settings.isOn("chat"), await settings.isOn("notifications")]).toEqual([
      false,
      false,
      true,
    ]);
    await settings.saveModelOf("worker-model", { provider: "a", modelId: "one" });
    await settings.saveModelOf("worker-model", null);
    expect(await settings.savedModelOf("worker-model")).toBeUndefined();
  }));

test.each([
  ["chatByDefault", "on", "chat off"],
  ["notifications", 1, "notifications on"],
  ["workerModel", "opus", "worker-model conversation"],
  ["answerCostLimit", "five", "cost-limit off"],
])("a wrong value of %s is named with its repair, and no key is lost", (key, value, repair) =>
  withSettings(async (path, lockPath) => {
    const text = JSON.stringify({ showDetails: true, [key]: value });
    await Bun.write(path, text);
    const settings = openSettings(path, lockPath);
    const named = `settings.json is damaged: the value of "${key}" is wrong. Run / settings ${repair} to replace it`;
    await expect(settings.isOn("chat")).rejects.toThrow(named);
    await expect(settings.setOn("chat", false)).rejects.toThrow(named);
    expect(await Bun.file(path).text()).toBe(text);
  }),
);

test("a stored subagent model serves each kind until that kind has its own", () =>
  withSettings(async (path, lockPath) => {
    const old = { provider: "a", modelId: "old" };
    await Bun.write(path, JSON.stringify({ subagentModel: old }));
    const settings = openSettings(path, lockPath);
    const kinds = () =>
      Promise.all((["explore-model", "worker-model", "summary-model"] as const).map(settings.savedModelOf));

    expect(await kinds()).toEqual([old, old, undefined]);
    await settings.saveModelOf("explore-model", null);
    expect(await kinds()).toEqual([undefined, old, undefined]);
  }));
