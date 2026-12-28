---
description: Have the agent hand parts of a job to other agents that search or code and report back.
---

# Subagents

The agent can hand work to another agent and get a short report back.

```text
› have subagents find every caller of openAgent
```

| Kind      | What it can do                             |
| --------- | ------------------------------------------ |
| `explore` | read and search. It cannot change anything |
| `worker`  | all coding tools                           |

```text
● Agents · 1 of 3 done
├ ✓ find all callers of openAgent · 12 steps · 34s
├ › read the test helpers · Reading test/support/chat.ts · 21s
└ › fix the parser · Running bun test · 18s
```

- Up to three run at once, background ones included. They cannot start more.
- Each one starts with its task, the folder and `AGENTS.md`, not with your conversation.
- The [details](./working#details) page shows each report. A report longer than about 2,000 tokens is cut.
- Esc or Ctrl+C stops the ones the agent waits for, and the agent goes on. A second press [stops the run](./working#stop-or-leave-a-run). Background ones go on.
- They are saved in the session and go on when an unfinished run resumes.
- What you write while they work goes to the main agent only.

## Which model

A subagent uses your model, or the one that you chose for its kind with `explore-model` or `worker-model` in [settings](./settings). When it is clearly useful, the agent can name another connected model itself, such as a cheaper one for a simple search. You can also ask for one. It [looks the model up](./models#models-the-agent-knows) first. A `worker` can look models up too.

```bash
/ use haiku subagents to find dead code
```

## Search rules

The search of `explore` skips `.git`, `node_modules` and what the `.gitignore` files ignore: those of the repository, from its root down to each searched folder, or without a repository those below the searched folder. It does not read `.git/info/exclude` or your global ignore file. A search that takes more than ten seconds of matching ends with an error.
