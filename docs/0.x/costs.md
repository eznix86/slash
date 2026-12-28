---
description: See what a session costs, set a limit per answer, spend less and see what fills the context.
---

# Usage and costs

slash uses your own provider account. The last line of a run shows the cost of the session. There is no limit until you set one. To stop an expensive answer, set a limit in dollars:

```bash
/ settings cost-limit 2
```

## The limit

The limit is per answer. When an answer reaches it, slash waits for your `y` before the next request. `y` allows up to the next doubling of the limit. `n`, Esc and Ctrl+C stop. Without a terminal, the run fails.

A model without prices never reaches the limit, and compaction is not stopped by it.

## Spend less

- Use a smaller model for simple work: `/ --model haiku ...`.
- Set `explore-model`, `worker-model` or `summary-model` to a cheaper model.
- Lower the [thinking level](./models#thinking).
- Start a `new` session for a new subject.

## What costs money

A provider can keep a copy of your conversation for a while, the prompt cache, so the next request reads it at a lower price.

| Thing                                             | Note                                           |
| ------------------------------------------------- | ---------------------------------------------- |
| each answer                                       | the model and thinking level set the price     |
| [subagents](./subagents)                          | counted in the cost of the run                 |
| [tasks the agent starts](./background-runs)       | each costs on its own                          |
| [schedules](./schedules)                          | each scheduled run costs                       |
| [compaction](./compaction)                        | the summary request does not use that copy     |
| keeping that copy for one hour, for your chats    | writing it costs more than the short copy      |
| a command that is not an obvious read             | the [judge model](./questions#the-judge-model) |
| a package or script that was not checked before   | the [inspect model](./inspect#who-reads)       |
| [auto](./production#auto) on a production machine | the small model counts toward the limit        |

## Usage report

```bash
/ usage            # or / insight
```

It shows what fills the context of the current session, why the cache was missed and what each model cost. In a chat, type `/usage`. It asks no model and changes nothing.

```text
Context · 217K of 1M · parts estimated
  tool results      141K  65%
  your messages      31K  14%
  answers            24K  11%
  tool definitions   12K   6%
  instructions        9K   4%

Largest items
  bun test               48K
  read src/kernel.ts     22K

Cache misses
  180K read again   $0.90   model changed: opus-5-6 → haiku-5-5
  205K read again   $1.02   no request for 1h 12m

Cost · $26.17
  anthropic/claude-opus-5-6     $24.90
  anthropic/claude-haiku-5-5     $1.27
```

A cache miss is a request that read much less from the cache than it could, so it cost more. The report lists the five most expensive ones with their cause:

| Cause                  | Meaning                                                  |
| ---------------------- | -------------------------------------------------------- |
| `model changed`        | the other model has no copy of the conversation          |
| `instructions changed` | the system prompt is not the same, for example AGENTS.md |
| `tools changed`        | the list of tools is not the same                        |
| `compacted`            | the older messages became a summary                      |
| `no request for`       | the pause was longer than the provider keeps the cache   |
| `cause not known`      | none of these                                            |
