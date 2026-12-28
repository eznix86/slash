---
description: Connect a model provider with a subscription, an API key or your own Ollama server.
---

# Providers and login

slash needs a model provider. Connect one with:

```bash
/ providers
```

Choose a provider, then sign in with a subscription or paste an API key. The list starts with the connected providers, then the common ones. When a provider has more than one way to sign in, slash asks which one. After the first sign-in, slash offers the model list.

With nothing connected, `/`, a prompt and a chat start with the [first-start guide](./installation#first-start). Without a terminal, a prompt stops and says to run `/ providers`.

API keys from environment variables are not used.

Choose a connected provider again to sign in another way or to disconnect it.

After you connect another provider, [`/ setup`](./installation#run-the-setup-again) helps you choose its models.

| In a list | Effect                    |
| --------- | ------------------------- |
| type      | filter the list           |
| ↑ ↓       | move                      |
| Enter     | choose                    |
| Esc       | leave, with exit code 130 |
| Ctrl+C    | leave, with exit code 130 |

Without a terminal, `/ providers` prints a plain list.

Logins and keys are stored in `~/.slash/auth.json`.

## Ollama

`/ providers` also connects [Ollama](https://ollama.com), for models on your own computer or server.

1. Choose Ollama.
2. Give the server address. The default is `http://127.0.0.1:11434`. No key is needed.
3. Choose a model. The list shows the downloaded models that can use tools, such as `ollama/qwen3:8b`.

A run loads the model first, to learn the context that the server gives it. A small context matters:

| Context of the model | What happens                                              |
| -------------------- | --------------------------------------------------------- |
| under 16,000 tokens  | the run warns you                                         |
| small                | a long conversation is summarized earlier                 |
| under 8,192 tokens   | it is not summarized. Start a new session when it is full |

Raise the context with `OLLAMA_CONTEXT_LENGTH` on the server, or with `num_ctx` in a Modelfile. Ollama drops the oldest messages of a longer prompt without an error.

A run also warns when `AGENTS.md` and the tools leave little room for the conversation.

Next: [choose a model](./models).
