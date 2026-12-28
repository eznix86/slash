---
description: See what a session costs, set a cost limit per answer, and spend less.
---

# Usage and costs

slash uses your own provider account. The last line of a run shows the cost of the whole session, as the providers' prices count it:

```text
4.2s · 15 MB · 3% CPU · opus-5-6 · 217K/1M · CH 99% · $26.17
```

See [the last line](./working#the-last-line) for each part.

For the cost of each model and the cache misses, run [`/ usage`](./usage).

## Set a limit

```bash
/ settings cost-limit 2
```

The limit is per answer, in dollars. No new model request starts over it until you say `y`, which allows the next doubling of the limit above what is spent. `n`, Esc and Ctrl+C stop. Compaction requests are not held, and [compaction while idle](./compaction#while-idle) does not count toward the limit. Without a terminal, a run over the limit fails. A model without prices never reaches the limit.

## What costs money

| Thing                                             | Note                                              |
| ------------------------------------------------- | ------------------------------------------------- |
| each answer                                       | the model and thinking level set the price        |
| [subagents](./subagents)                          | counted in the cost of the run                    |
| [tasks the agent starts](./background-runs)       | each costs on its own                             |
| [schedules](./schedules)                          | each scheduled run costs                          |
| [compaction](./compaction)                        | the summary request does not use the prompt cache |
| [the summary model](./compaction#the-summary-model) | a failed try and the main model both count       |
| the one hour prompt cache of your conversations   | writing it costs more than the short one          |
| a command that is not an obvious read             | the [judge model](./questions#the-judge-model)    |
| [auto](./production#auto) on a production machine | the small model counts toward the limit           |

## Spend less

- Use a smaller model for simple work: `/ --model haiku ...`.
- Set `explore-model`, `worker-model` or `summary-model` to a cheaper model.
- Lower the [thinking level](./models#thinking).
- Start a `new` session for a new subject.
- Look at the [usage report](./usage) to see what fills the context.
