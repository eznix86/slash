---
description: Choose the default model, use another one for a single run, and set how much it thinks.
---

# Models and thinking

Choose the model that answers you:

```bash
/ models
```

It lists the models of your connected [providers](./providers), then asks how much the model thinks, when it can think. The choice applies to every folder. To choose the models for subagents, summaries and [reading outside code](./inspect#who-reads) too, run [`/ setup`](./installation#run-the-setup-again).

Without a choice, the model is `anthropic/claude-opus-5-6`. When its provider is not connected but another one is, a run offers the model list. Without a terminal it stops and points to `/ models`.

## One run with another model

```bash
/ --model haiku rename this variable
/ --model anthropic/claude-opus-5-5 a question
/ --model anthropic/claude-opus-5-5 new fix it
```

`--model` takes an id or `provider/id`. A short name such as `haiku` or `opus` takes the newest connected model of that family, first from the provider of your default model. When a name fits more than one model, the run stops and lists them. Options go before the prompt.

## Thinking

Press Ctrl+T to go to the next thinking level: `off`, `minimal`, `low`, `medium`, `high`, `xhigh` and `max`. Each model has some of these. You can press it while a run works and at the prompt of a chat.

The level is saved for that model and applies from the next request. The first line of a run and the line at the bottom show it. Without a choice, no level is sent.

Ollama models often offer only `off` and `medium`, which means on.

More thinking costs more.

## Models the agent knows

The agent looks up your connected models before it names one. When a loose name fits several different models, it asks you which one you mean. It sees the context size and the price of each.

## In scripts

Without a terminal, `/ models` prints a plain list. Each line ends with the chosen thinking level, if there is one.
