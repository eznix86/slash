---
description: Have the agent hand parts of a job to other agents that search or code and report back.
---

# Subagents

A subagent is another agent that does one part of the job and reports back. It keeps long searches out of your conversation.

```text
› have subagents find every caller of openAgent
```

```text
● Agents · 1 of 3 done
├ ✓ find all callers of openAgent · 12 steps · 34s
├ › read the test helpers · Reading test/support/chat.ts · 21s
└ › fix the parser · Running bun test · 18s
```

| Kind      | What it can do                             |
| --------- | ------------------------------------------ |
| `explore` | read and search. It cannot change anything |
| `worker`  | all coding tools                           |

Up to three run at once. Each one gets its task, the folder and `AGENTS.md`, not your conversation. Ctrl+O shows their reports.

## Which model

A subagent uses your model, unless you chose another for its kind. To choose, set `explore-model` or `worker-model` in [settings](./settings). You can also ask for one:

```bash
/ use haiku subagents to find dead code
```

The agent may choose a cheaper model itself for a simple search.

## What explore searches

It skips `.git`, `node_modules` and what `.gitignore` files ignore. It can read files that only your private git excludes list.
