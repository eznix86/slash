---
description: Summarize a long conversation so that each request stays smaller, by hand or by itself.
---

# Compaction

Compaction summarizes a long conversation, so each request stays smaller. It happens by itself near the end of the context, or earlier with `compact-at`. You can also do it now:

```bash
/ compact
/ g compact
```

```text
Compacted · 291K → 24K · $0.31
```

Older messages stay in the session. The model gets the summary and the latest messages. The size after is an estimate until the next request, and the price is shown when it is known.

## Say what to keep

In a chat:

```text
› /compact keep the test names
```

Esc or Ctrl+C stops it and changes nothing.

While the agent works, press `/` and type `compact`. The summary is made at its next step. To say what to keep then, type one more slash first: `/compact keep the names`.

## While idle

A chat that you leave open, and a background task that waits, compacts shortly before the provider forgets its prompt cache, when the conversation is over `compact-idle`:

```text
Compacted while idle · 291K → 24K · $0.31
```

It costs money, but not against the cost limit of an answer. It works with Anthropic, GitHub Copilot and Radius models. A closed chat does nothing.

## The summary model

Your main model makes the summaries. To use a cheaper one, set `summary-model` in [`/ setup`](./installation#run-the-setup-again) or in [settings](./settings):

```bash
/ settings summary-model <model>
```

The main model is used instead, with a warning, when the summary model is not connected, fails, or cannot hold the conversation. The price counts each model that ran.

A model with less than 8,192 tokens of context cannot summarize.

## Settings

| Setting         | Meaning                                                | Default        |
| --------------- | ------------------------------------------------------ | -------------- |
| `summary-model` | the model that makes the summaries                     | `conversation` |
| `compact-at`    | tokens of context at which compaction starts           | `default`      |
| `compact-idle`  | compaction while idle above this many tokens, or `off` | `150K`         |

A `compact-at` amount that the instructions and tools nearly fill is not used, and a warning says so.

A summary request does not use the prompt cache. It pays the normal input price for the older messages, plus the output of the summary.
