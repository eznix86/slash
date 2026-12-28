---
description: Summarize a long conversation so that each request stays smaller, by hand or by itself.
---

# Compaction

A long conversation is summarized so that each request stays smaller. Older messages stay in the session. The model gets the summary and the latest messages.

```text
Compacted · 291K → 24K · $0.31
```

It happens by itself near the end of the context, or from the amount in `compact-at`. A model with less than 8,192 tokens of context cannot summarize. The price is shown when it is known. The size after is an estimate until the next request.

## Do it now

```bash
/ compact
/ g compact
```

In a chat you can say what to keep:

```text
› /compact keep the test names
```

Esc or Ctrl+C stops it and changes nothing. While the agent works, type `/compact`, and the summary is placed at its next step. There, words after it need a second slash, `//compact keep the names`, because `/compact the css` is a message to the agent.

A single run waits after its answer for a summary that is still running: `Compacting · esc stops`. Without a terminal it waits too, and says only the result.

## While idle

Your conversations ask the provider to keep its prompt cache for one hour. Subagents, runs started with `/ b` and tasks that the agent starts keep the short one, which is five minutes with Anthropic. Writing the long cache costs more than the short one, and the price counts it.

An open chat, and a background task that waits, compacts shortly before its cache expires, when the context is over `compact-idle`:

```text
Compacted while idle · 291K → 24K · $0.31
```

- It does this once per pause, and not during a run, a question, a background command or subagent, with a terminal open, or while you type. A draft stays.
- A message that you send during the summary is answered at once, and the summary is placed afterwards.
- It costs money and counts in the price, not in the cost limit of an answer.
- It happens only for models with a known cache life, at present those of Anthropic, GitHub Copilot and Radius.
- A closed chat does nothing. When a task compacted while nobody watched, opening it says so. When the computer slept past that time, nothing happens, because the cache is gone already.

## The summary model

Your main model makes the summaries. To use another one, such as a cheaper one, set `summary-model` in [`/ setup`](./installation#run-the-setup-again) or in [settings](./settings):

```bash
/ settings summary-model <model>
```

The main model makes the summary instead, with one short warning, when the conversation does not fit in the summary model, when that model is not connected, or when its request fails. The price counts the model that ran, and both when both ran.

## Settings

| Setting         | Meaning                                                | Default        |
| --------------- | ------------------------------------------------------ | -------------- |
| `summary-model` | the model that makes the summaries                     | `conversation` |
| `compact-at`    | tokens of context at which compaction starts           | `default`      |
| `compact-idle`  | compaction while idle above this many tokens, or `off` | `150K`         |

An amount in `compact-at` that the instructions and tools nearly fill is not used, and a warning says so.

The summary request does not use the prompt cache. It pays the normal input price for the older messages as text, plus the output of the summary.
