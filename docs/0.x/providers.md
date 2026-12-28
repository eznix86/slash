---
description: Connect a model provider with a subscription, an API key or your own Ollama server.
---

# Providers and login

slash needs a model provider. Connect one:

```bash
/ providers
```

Choose a provider, then sign in with a subscription or paste an API key. The connected providers come first, then the common ones. After the first sign-in, slash offers the model list.

With nothing connected, `/`, a prompt and a chat start with the [first-start guide](./installation#first-start). Without a terminal, a prompt stops and says to run `/ providers`.

Choose a connected provider again to sign in another way or to disconnect it. After you connect another one, [`/ setup`](./installation#run-the-setup-again) helps you choose its models.

API keys from environment variables are not used. Logins and keys are stored in `~/.slash/auth.json`.

| In a list   | Effect                    |
| ----------- | ------------------------- |
| type        | filter the list           |
| ↑ ↓         | move                      |
| Enter       | choose                    |
| Esc, Ctrl+C | leave, with exit code 130 |

Without a terminal, `/ providers` prints a plain list.

## Ollama

Use [Ollama](https://ollama.com) for models on your own computer or server.

1. In `/ providers`, choose Ollama.
2. Give the server address. The default is `http://127.0.0.1:11434`. No key is needed.
3. Choose a model. The list shows the downloaded models that can use tools, such as `ollama/qwen3:8b`.

Give the model a large context. Set `OLLAMA_CONTEXT_LENGTH` on the server, or `num_ctx` in a Modelfile. Ollama drops the oldest messages of a longer prompt without an error.

| Context of the model | What happens                                              |
| -------------------- | --------------------------------------------------------- |
| under 16,000 tokens  | the run warns you                                         |
| small                | a long conversation is summarized earlier                 |
| under 8,192 tokens   | it is not summarized. Start a new session when it is full |

A run also warns when `AGENTS.md` and the tools leave little room for the conversation.

Next: [choose a model](./models).
