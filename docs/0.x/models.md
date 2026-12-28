---
description: Choose the default model, use another one for a single run, and set how much it thinks.
---

# Models and thinking

```bash
/ models
```

It lists the models of the connected [providers](./providers), each with the name of its provider. The id is shown only when two rows would look the same, and the filter finds it too. The choice applies to every folder. It asks for the thinking level after the model.

To choose the main model and the ones for subagents and summaries in one go, run [`/ setup`](./installation#run-the-setup-again).

Without a choice, the model is `anthropic/claude-opus-5-6`. When its provider is not connected but another one is, a run offers the model list. Without a terminal it stops and points to `/ models`.

## One run with another model

```bash
/ --model anthropic/claude-opus-5-5 a question
/ --model haiku rename this variable
/ --model anthropic/claude-opus-5-5 new fix it
```

`--model` takes an id or `provider/id`. A short name such as `haiku` or `opus` takes the newest connected model of that family, first from the provider of your default model. When a name fits more than one model, the run stops and lists them. Options go before the prompt.

Without a terminal, `/ models` prints a plain list. Each line ends with the chosen thinking level, if there is one.

## Models the agent knows

The agent looks up your connected models with `available_models` before it names one. It does not guess a name from memory. When a loose name fits several models that differ, it asks you which one you mean.

A search takes words that must all match the provider, id or name, such as `anthropic haiku`. Each result shows the context size and the price per million tokens, or that the model is free or has no known price.

## Thinking

Press Ctrl+T to go to the next thinking level of the model, from low to high and round. The levels depend on the model: `off`, `minimal`, `low`, `medium`, `high`, `xhigh` and `max`. It works where Ctrl+O works. Several quick presses count as one.

The level is saved for that model and applies from the next request. The first line and the line below show a chosen level. Without a choice, no level is sent.

Ollama models offer what their template can obey: often only `off` and `medium`, which means on.

More thinking costs more.
