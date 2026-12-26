type Show = { capabilities: string[]; parameters?: string; template?: string; modelfile?: string };

type Answer = { content?: string; reasoning?: string; tool?: { name: string; arguments: object } };

export function fakeOllama(
  models: Record<string, Show> = { "tiny:latest": { capabilities: ["completion", "tools"] } },
) {
  const fake = {
    models,
    context: 32_768,
    hang: false,
    answers: [] as Answer[],
    chats: [] as any[],
    requests: [] as string[],
  };
  let loaded: string | undefined;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const { pathname } = new URL(request.url);
      fake.requests.push(pathname);
      if (fake.hang) return new Promise<Response>(() => {});
      const body = request.method === "POST" ? ((await request.json()) as any) : undefined;
      switch (pathname) {
        case "/api/version":
          return Response.json({ version: "0.40.25" });
        case "/api/tags":
          return Response.json({ models: Object.keys(fake.models).map((name) => ({ name, model: name })) });
        case "/api/show":
          return Response.json({
            ...fake.models[body.model],
            model_info: { "general.architecture": "llama", "llama.context_length": 131_072 },
          });
        case "/api/generate":
          loaded = body.model;
          return Response.json({ model: loaded, done: true, done_reason: "load" });
        case "/api/ps":
          return Response.json({ models: loaded ? [{ name: loaded, context_length: fake.context }] : [] });
        case "/v1/chat/completions":
          fake.chats.push(body);
          return stream(fake.answers.shift() ?? { content: "Done." });
        default:
          return new Response("not found", { status: 404 });
      }
    },
  });
  return Object.assign(fake, { url: server.url, stop: () => server.stop(true) });
}

function stream({ content, reasoning, tool }: Answer) {
  const chunk = (delta: object, finish_reason: string | null = null) => ({
    id: "chatcmpl-1",
    object: "chat.completion.chunk",
    choices: [{ index: 0, delta: { role: "assistant", content: "", ...delta }, finish_reason }],
  });
  const call = tool && { name: tool.name, arguments: JSON.stringify(tool.arguments) };
  const chunks = [
    ...(reasoning ? [chunk({ reasoning })] : []),
    ...(content ? [chunk({ content })] : []),
    ...(call ? [chunk({ tool_calls: [{ index: 0, id: "call_1", type: "function", function: call }] })] : []),
    chunk({}, tool ? "tool_calls" : "stop"),
    { id: "chatcmpl-1", choices: [], usage: { prompt_tokens: 20, completion_tokens: 5, total_tokens: 25 } },
  ];
  const events = [...chunks.map((event) => JSON.stringify(event)), "[DONE]"];
  return new Response(events.map((event) => `data: ${event}\n\n`).join(""), {
    headers: { "content-type": "text/event-stream" },
  });
}
