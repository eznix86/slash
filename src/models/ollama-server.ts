export const DEFAULT_ADDRESS = "http://127.0.0.1:11434";

const REACH_TIMEOUT = 1000;
const DETAILS_TIMEOUT = 5000;

export type ThinkingControl = "levels" | "toggle" | "none";

export type OllamaModel = {
  id: string;
  hasTools: boolean;
  hasThinking: boolean;
  hasVision: boolean;
  thinkingControl: ThinkingControl;
  trainedContext?: number;
  contextParameter?: number;
};

type Shown = {
  capabilities?: string[];
  parameters?: string;
  template?: string;
  modelfile?: string;
  model_info?: Record<string, unknown> | null;
};

export function serverAddress(typed: string) {
  const text = typed.trim() || DEFAULT_ADDRESS;
  const url = URL.parse(text.includes("://") ? text : `http://${text}`);
  if (!url || !/^https?:$/.test(url.protocol)) throw new Error(`Not a server address: ${text}`);
  const path = url.pathname.replace(/\/+$/, "").replace(/\/(v1|api)$/, "");
  return `${url.origin}${path}`;
}

export async function checkServer(address: string, signal?: AbortSignal) {
  const { version } = await reach<{ version?: unknown }>(address, "/api/version", signal);
  if (typeof version !== "string") throw unreachable(address);
}

export async function listServerModels(address: string, signal?: AbortSignal): Promise<OllamaModel[]> {
  const { models } = await reach<{ models?: { name: string }[] }>(address, "/api/tags", signal);
  if (!models) throw unreachable(address);
  const deadline = within(DETAILS_TIMEOUT, signal);
  const shown = await Promise.all(models.map(({ name }) => show(address, name, deadline)));
  signal?.throwIfAborted();
  return shown.filter((model) => model !== undefined);
}

export async function loadServerModel(address: string, id: string) {
  const loaded = await generate(address, id);
  if (!loaded.ok) {
    const { error } = parsedOrEmpty(loaded.text);
    throw new Error(`Ollama cannot load ${id}: ${error ?? loaded.status}`);
  }
  const { models = [] } = await reach<{ models?: { name: string; context_length?: number }[] }>(address, "/api/ps");
  return models.find((model) => model.name === id)?.context_length;
}

async function generate(address: string, id: string) {
  try {
    const response = await fetch(`${address}/api/generate`, post({ model: id, stream: false }));
    return { ok: response.ok, status: response.status, text: await response.text() };
  } catch {
    throw new Error(`Ollama stopped answering at ${address} while it loaded ${id}. Start it with ollama serve.`);
  }
}

function parsedOrEmpty(text: string): { error?: string } {
  try {
    return (JSON.parse(text) as { error?: string } | null) ?? {};
  } catch {
    return {};
  }
}

function show(address: string, id: string, signal: AbortSignal) {
  return details(address, id, signal).catch(() => undefined);
}

async function details(address: string, id: string, signal: AbortSignal): Promise<OllamaModel | undefined> {
  const response = await fetch(`${address}/api/show`, { ...post({ model: id }), signal });
  if (!response.ok) return undefined;
  const shown = (await response.json()) as Shown;
  const { capabilities = [], parameters = "", model_info = {} } = shown;
  if (!model_info) return undefined;
  const trained = model_info[`${model_info["general.architecture"]}.context_length`];
  const contextParameter = /^num_ctx\s+(\d+)/m.exec(parameters)?.[1];
  return {
    id,
    hasTools: capabilities.includes("completion") && capabilities.includes("tools"),
    hasThinking: capabilities.includes("thinking"),
    hasVision: capabilities.includes("vision"),
    thinkingControl: thinkingControl(shown),
    trainedContext: typeof trained === "number" ? trained : undefined,
    contextParameter: contextParameter ? Number(contextParameter) : undefined,
  };
}

function thinkingControl({ template = "", modelfile = "" }: Shown): ThinkingControl {
  if (/reasoning_effort|\.ThinkLevel/.test(template)) return "levels";
  return /enable_thinking|\.Think\b|\.IsThinkSet/.test(template) || /^RENDERER /m.test(modelfile) ? "toggle" : "none";
}

async function reach<T>(address: string, path: string, signal?: AbortSignal): Promise<T> {
  try {
    const response = await fetch(`${address}${path}`, { signal: within(REACH_TIMEOUT, signal) });
    if (response.ok) return (await response.json()) as T;
  } catch {
    signal?.throwIfAborted();
  }
  throw unreachable(address);
}

function within(milliseconds: number, signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(milliseconds);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

function post(body: object) {
  return { method: "POST", body: JSON.stringify(body) };
}

export function unreachable(address: string) {
  return new Error(`Ollama does not answer at ${address}. Start it with ollama serve.`);
}
