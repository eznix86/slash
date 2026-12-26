import { afterEach, expect, test } from "bun:test";
import { listServerModels, loadServerModel } from "~/models/ollama-server.ts";

const servers: { stop(): void }[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.stop();
});

function serving(answer: (path: string, request: Request) => Response | Promise<Response>) {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => answer(new URL(request.url).pathname, request),
  });
  servers.push({ stop: () => void server.stop(true) });
  return { address: server.url.origin, stop: () => server.stop(true) };
}

const shown = { capabilities: ["completion", "tools"], model_info: {} };

const stalled = () => new Response(new ReadableStream({ start: (stream) => stream.enqueue('{"capa') }));

test.each([
  ["stalls after its headers", stalled],
  ["is not JSON", () => new Response("{broken")],
  ["has no model information", () => Response.json({ capabilities: ["tools"], model_info: null })],
  ["is null", () => Response.json(null)],
])(
  "a model whose details answer %s is left out, and the others stay",
  async (_name, broken) => {
    const { address } = serving(async (path, request) => {
      if (path === "/api/tags") return Response.json({ models: [{ name: "good" }, { name: "bad" }] });
      const { model } = (await request.json()) as { model: string };
      return model === "bad" ? broken() : Response.json(shown);
    });
    expect((await listServerModels(address)).map(({ id }) => id)).toEqual(["good"]);
  },
  15_000,
);

test("a list that the caller gave up on fails instead of losing models", async () => {
  const abort = new AbortController();
  const { address } = serving((path) => {
    if (path === "/api/tags") return Response.json({ models: [{ name: "bad" }] });
    setTimeout(() => abort.abort(new Error("given up")), 20);
    return stalled();
  });
  await expect(listServerModels(address, abort.signal)).rejects.toThrow("given up");
});

const WENT_AWAY = /Ollama stopped answering at .* while it loaded tiny\. Start it with ollama serve\./;

test.each([
  ["before it answers", () => new Promise<Response>(() => {})],
  ["in the middle of its answer", stalled],
])("a server that goes away %s while a model loads is named", async (_name, answer) => {
  const server = serving(() => {
    setTimeout(() => void server.stop(), 50);
    return answer();
  });
  await expect(loadServerModel(server.address, "tiny")).rejects.toThrow(WENT_AWAY);
});
