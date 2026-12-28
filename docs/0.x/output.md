---
description: Read the line of figures, open the details and see how long output is cut.
---

# Read the output

The answer stays short. Press Ctrl+O to see everything behind it.

## Details

The details page shows the thinking of the model, each command with its output, the changed lines and the reports of subagents.

| Key                     | Effect   |
| ----------------------- | -------- |
| Ctrl+O, Esc             | go back  |
| ↑ ↓, Page Up, Page Down | scroll   |
| `g`, `G`                | top, end |

It works while a run goes on and at the prompt of a chat. A `· ctrl+o` on the bottom line says that there is something to see. Some models send no thinking.

## The last line

While the agent works, the line shows the time, the size of the conversation and the tokens of this answer:

```text
• Working (65s) · 291K/1M · ↑1.9M ↓22.9k
```

A run that succeeds ends with its figures:

```text
4.2s · 15 MB · 3% CPU · opus-5-6 · 217K/1M · CH 99% · $26.17
```

| Part       | Meaning                                                      |
| ---------- | ------------------------------------------------------------ |
| `4.2s`     | the time of the run                                          |
| `15 MB`    | the most memory that the agent used                          |
| `3% CPU`   | its share of the processor                                   |
| `opus-5-6` | the model that answered                                      |
| `217K/1M`  | the size of the conversation and what the model can hold     |
| `CH 99%`   | the share of the input that came from the cache              |
| `$26.17`   | the cost of the whole session, at the prices of the provider |

A part that is unknown or zero is left out. For more about cost, see [Usage and costs](./costs).

## Long output

| What                      | Shown                                  |
| ------------------------- | -------------------------------------- |
| the lines of one edit     | 8, then `… 12 more lines` for the rest |
| the list of changed files | the 5 with the most changes            |
| the output of a command   | the first 20 and the last 80 lines     |

## Colors

Green marks your messages, running work and key names. A red dot marks a failed step. The colors [follow your terminal](./settings#themes-and-simple-terminals), and `NO_COLOR` turns them off.
