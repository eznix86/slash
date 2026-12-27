import { afterEach, describe, expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { FileCredentialStore } from "~/auth/credentials.ts";
import { openSettings } from "~/config/settings.ts";
import { createProject, finished } from "~test/support/project.ts";

let project: Awaited<ReturnType<typeof createProject>>;
afterEach(() => project.remove());

const SECRET = "sk-secret-value";

const settingsRemedy = "is damaged. Delete it, then choose a model with / models.";
const wrongModel =
  'is damaged: the value of "model" is wrong. Run / settings model <model> to replace it, or fix that key.';
const authRemedy = "is damaged. Fix it, or delete it and connect again with / providers.";

describe.each([
  ["settings.json", `{"model":`, settingsRemedy],
  ["settings.json", "null", settingsRemedy],
  ["settings.json", "[]", settingsRemedy],
  ["settings.json", `{"model":"opus"}`, wrongModel],
  ["settings.json", `{"model":{"provider":"alpha"}}`, wrongModel],
  ["auth.json", `{"alpha":{"type":"api_key","key":"${SECRET}"`, authRemedy],
  ["auth.json", `{"alpha":"${SECRET}"}`, authRemedy],
  ["auth.json", `{"alpha":{"type":"password","key":"${SECRET}"}}`, authRemedy],
  ["auth.json", "null", authRemedy],
  ["auth.json", "[]", authRemedy],
])("%s holding %s", (name, content, remedy) => {
  test("is named with its remedy, printed without its content and left as it is", async () => {
    project = await createProject();
    const file = join(project.home, name);
    await Bun.write(file, content);

    for (const args of [["hello"], ["models"]]) {
      const { exitCode, stdout, stderr } = await project.run("report", args);
      expect(exitCode).toBe(1);
      expect(stdout).toBe("");
      expect(stderr).toEndWith(`/: ${file} ${remedy}\n`);
      expect(stderr).not.toContain(SECRET);
    }
    expect(await Bun.file(file).text()).toBe(content);
  });
});

test("without SLASH_HOME the damaged file is named under ~/.slash", async () => {
  project = await createProject();
  await Bun.write(join(project.root, ".slash", "settings.json"), "null");

  const { stderr } = await finished(
    Bun.spawn([...project.command, "models"], {
      cwd: project.folder,
      env: { ...project.env("report"), SLASH_HOME: undefined, HOME: project.root },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    }),
  );

  expect(stderr).toBe(`/: ~/.slash/settings.json ${settingsRemedy}\n`);
});

test("saving refuses a damaged file and does not replace it", async () => {
  project = await createProject();
  const settings = join(project.home, "settings.json");
  const auth = join(project.home, "auth.json");
  await Bun.write(settings, "null");
  await Bun.write(auth, "null");
  const store = new FileCredentialStore(auth, join(project.home, "auth.lock"));

  await expect(
    openSettings(settings, join(project.home, "settings.lock")).saveModel({ provider: "alpha", modelId: "big" }),
  ).rejects.toThrow("is damaged");
  await expect(store.modify("alpha", async () => ({ type: "api_key", key: "k" }))).rejects.toThrow("is damaged");
  await expect(store.delete("alpha")).rejects.toThrow("is damaged");
  expect(await Bun.file(settings).text()).toBe("null");
  expect(await Bun.file(auth).text()).toBe("null");
});

test("unknown fields are allowed, and a saved login keeps those in auth.json", async () => {
  project = await createProject();
  const auth = join(project.home, "auth.json");
  await Bun.write(auth, JSON.stringify({ alpha: { type: "api_key", key: "k", added: "later" } }));
  await Bun.write(join(project.home, "settings.json"), JSON.stringify({ added: "later" }));

  await new FileCredentialStore(auth, join(project.home, "auth.lock")).modify("beta", async () => ({
    type: "api_key",
    key: "k",
  }));

  expect((await project.read("auth.json")).alpha.added).toBe("later");
  expect((await project.run("report", ["hello"])).exitCode).toBe(0);
});

test("a missing or empty object file is normal", async () => {
  project = await createProject();
  await Bun.write(join(project.home, "settings.json"), "{}");
  expect((await project.run("report", ["hello"])).exitCode).toBe(0);

  await rm(join(project.home, "settings.json"));
  await rm(join(project.home, "auth.json"));
  expect((await project.run("report", ["models"])).stdout).toBe(
    "No model is connected yet. Run / providers to connect one.\n",
  );
  await Bun.write(join(project.home, "auth.json"), "{}");
  expect((await project.run("report", ["models"])).stdout).toBe(
    "No model is connected yet. Run / providers to connect one.\n",
  );
});
