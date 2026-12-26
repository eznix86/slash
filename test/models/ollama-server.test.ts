import { expect, test } from "bun:test";
import { builtinProviders } from "@earendil-works/pi-ai/providers/all";
import { ollamaProvider } from "~/models/ollama.ts";
import { serverAddress } from "~/models/ollama-server.ts";

test("a typed address gets the default, a scheme, and loses the API path and the last slash", () => {
  expect(serverAddress("  ")).toBe("http://127.0.0.1:11434");
  expect(serverAddress("box:8080/")).toBe("http://box:8080");
  expect(serverAddress("https://box/ollama/api")).toBe("https://box/ollama");
  expect(() => serverAddress("ftp://box")).toThrow("Not a server address");
});

test("no built-in provider has the ID of the Ollama provider", () => {
  expect(builtinProviders().map(({ id }) => id)).not.toContain(ollamaProvider().id);
});
