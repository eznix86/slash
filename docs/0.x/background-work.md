---
description: Let the agent run commands and subagents beside its answer, watch them, and stop them.
---

# Parallel work in a chat

The agent can run a long command, such as a dev server, or a [subagent](./subagents) beside its answer.

```text
› run the dev server and check the login page
```

For a whole run that gives your shell back, see [Background tasks](./background-runs).

<a id="the-activity-bar"></a>

## Watch it

The last line of the screen counts what runs:

```text
2 agents · 1 command · 1 terminal · 3 tasks · 1 waits for you     ↓ open
```

Press ↓ on an empty `›` line to open the list. It works during a run too. At `›` you can also type `/tasks`. Its last row, `All tasks`, opens [the list of sessions and tasks](./sessions#the-list), and `/tasks` opens that list at once when nothing works in the chat.

```text
  Agents
› explore  find the login code   12 steps · Read src/auth.ts
  Commands
  bun run dev                    4m
  Terminals
  t1 python3                     2m
  Tasks
  #3 update the README           waits for you · ~/code/app
enter opens · x twice stops · esc back
```

Enter opens the row: the transcript of a subagent, the log of a command, a [terminal](./terminals#visit-a-terminal) or a task. The keys are [those of `/ tasks`](./background-runs#the-list-of-tasks).

When a command or subagent ends, the agent is told, also when the chat is idle:

```text
● npm test ended · exit 0 · 2m 10s
```

## Send a message now

A message that you [send with Enter](./working#write-to-the-agent) waits for the agent to finish its step. Press Enter again to move the running command to the background, so the agent reads your message now. The command goes on. A subagent does not move.

## Waiting

A single run waits until the work has ended, then the agent finishes its answer:

```text
• Waiting for 1 command (12s) · ctrl+c stops · ctrl+b background
```

The agent marks a command that does not end by itself, such as a dev server. A single run stops it when it answers. A chat keeps it.

## When you leave

| What you do                       | Effect                                                           |
| --------------------------------- | ---------------------------------------------------------------- |
| Esc, Ctrl+D or empty Enter at `›` | asks: `Esc again stops 1 command · ctrl+b keeps it`, then leaves |
| Ctrl+C at `›`                     | stops everything and leaves at once                              |
| `/new`, `/s`, `/g`, `/models`     | asks first, then stops it and switches                           |
| Ctrl+B                            | keeps it in a background run                                     |
| close the terminal                | keeps it in a background run                                     |

## Limits

One conversation runs at most ten background commands and three subagents at once. More subagents wait. When a background command ends, slash stops what it left running, except for a command that you moved there with a second Enter.
