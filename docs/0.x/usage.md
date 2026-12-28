---
description: See what fills the context, why the cache was missed and what each model cost.
---

# Usage report

```bash
/ usage
/ insight       # the same
/ g usage       # the global conversation
```

In a [chat](./chat), type `/usage` or `/insight`.

The report is about the current session. It only reads: it asks no model and changes nothing. It also works while another run holds the session. Without a terminal, it is plain text.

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
  anthropic/claude-haiku-4-5     $1.27
```

## Context

This is what the model has now. After a [compaction](./compaction), the older messages are not counted.

The total is the size of the last request. The parts are estimates, scaled to that total. Right after a compaction there is no measured total yet. Then the total is an estimate too, and the report says so.

`notes` are what slash itself adds, such as the open [todos](./todos). `summaries` are what a compaction kept of the older messages.

## Largest items

Up to five tool results or messages that take the most room.

## Cache misses

A miss is a request that read much less from the prompt cache than it could. The report lists the five most expensive ones, over the whole session, and counts the rest. It names each cause that it finds:

| Cause                  | Meaning                                                   |
| ---------------------- | --------------------------------------------------------- |
| `model changed`        | the other model has no copy of the conversation           |
| `instructions changed` | the system prompt is not the same, for example AGENTS.md  |
| `tools changed`        | the list of tools is not the same                         |
| `compacted`            | the older messages became a summary                       |
| `no request for`       | the pause was longer than the provider keeps the cache    |
| `cause not known`      | none of these                                             |

When it is not known how long a provider keeps the cache, a pause of more than an hour counts as the cause. A model without prices shows no amount. Some providers report no cache use, and the report says that.

## Cost

The cost of each model, with [subagents](./subagents) and compactions. The total is the amount on [the last line](./working#the-last-line) of a run. A session without cost has no such section.
