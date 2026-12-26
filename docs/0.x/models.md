# Models and thinking

```bash
/ models
```

It lists the models of the connected [providers](./providers). The choice applies to every folder. It asks for the thinking level after the model.

Without a choice, the model is `anthropic/claude-opus-5-6`. When its provider is not connected but another one is, a run offers the model list. Without a terminal it stops and points to `/ models`.

## One run with another model

```bash
/ --model anthropic/claude-opus-5-5 a question
/ --model haiku rename this variable
/ --model anthropic/claude-opus-5-5 new fix it
```

`--model` takes an id or `provider/id`. A short name such as `haiku` or `opus` takes the newest connected model of that family, first from the provider of your default model. Options go before the prompt.

Without a terminal, `/ models` prints a plain list. Each line ends with the chosen thinking level, if there is one.

## Models the agent knows

The agent looks up your connected models with `available_models` before it names one. It does not guess a name from memory. When a loose name fits several models that differ, it asks you which one you mean.

A search takes words that must all match the provider, id or name, such as `anthropic haiku`. Each result shows the price per million tokens and the context size.

## Thinking

Press Ctrl+T to go to the next thinking level of the model, from low to high and round. It works where Ctrl+O works. Several quick presses count as one.

The level is saved for that model about half a second later, or when you send a message, and applies from the next request. The first line and the line below show a chosen level. Without a choice, no level is sent.

Ollama models offer what their template can obey: often only `off` and `medium`, which means on.

More thinking costs more.
