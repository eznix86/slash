import type { ModelChoice } from "~/config/settings.ts";

export const MAIN_TABLE: readonly ModelChoice[] = [
  { provider: "anthropic", modelId: "claude-opus-5-6" },
  { provider: "anthropic", modelId: "claude-sonnet-5-6" },
  { provider: "openai", modelId: "gpt-6.2-sol" },
  { provider: "openai", modelId: "gpt-6.1-terra" },
  { provider: "openai-codex", modelId: "gpt-6.2-sol" },
  { provider: "openai-codex", modelId: "gpt-6.1-terra" },
  { provider: "openrouter", modelId: "anthropic/claude-opus-5.6" },
  { provider: "openrouter", modelId: "openai/gpt-6.2-sol" },
  { provider: "openrouter", modelId: "deepseek/deepseek-v4.1-flash-1214" },
  { provider: "github-copilot", modelId: "claude-opus-5.5" },
  { provider: "github-copilot", modelId: "gpt-6.1-sol" },
  { provider: "google", modelId: "gemini-4-neon" },
  { provider: "google", modelId: "gemini-4-hydrogen" },
];
