import { expect, spyOn, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { App } from "~/app.ts";
import { showMachines } from "~/commands/machines.ts";
import type { Home } from "~/config/home.ts";
import { deletableListPrompt, type Remove } from "~/console/prompts/deletable-list.ts";
import type { Option } from "~/console/prompts/list.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import { openMachineStore } from "~/machines/store.ts";
import { Interrupted } from "~/support/interrupt.ts";
import { until } from "~test/support/background.ts";

const plain = new Proxy({} as Palette, { get: () => (text: string) => text });

test("a machine that another program removed first is said in the list, which is read again", async () => {
  const directory = await mkdtemp(join(tmpdir(), "slash-machines-"));
  const home = {
    directory,
    machinesFile: join(directory, "machines.json"),
    machinesLockFile: join(directory, "machines.lock"),
  } as Home;
  const store = openMachineStore(home);
  await store.add({ host: "web1" });
  let shown = "";
  const terminal = {
    holdKeyboard: () => ({ [Symbol.dispose]() {} }),
    async chooseOrDelete(title: string, options: Option[], initialValue: string, remove: Remove<string>) {
      const prompt = deletableListPrompt({ title, options, initialValue, rows: () => 30, remove }, plain);
      using _opened = prompt.opens!(() => {});
      await store.remove("web1");
      await store.add({ host: "web2" });
      prompt.press({ name: "up" });
      const clock = spyOn(performance, "now").mockReturnValue(0);
      prompt.press({ name: "text", text: "x" });
      clock.mockReturnValue(1000);
      prompt.press({ name: "text", text: "x" });
      clock.mockRestore();
      shown = await until(() => {
        const lines = prompt.lines(80).join("\n");
        return lines.includes("There is no machine web1") ? lines : undefined;
      });
      throw new Interrupted();
    },
  };

  try {
    await showMachines({ home, terminal } as unknown as App);
    expect(shown).toContain("web2");
    expect(shown).not.toContain("  web1  ");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
