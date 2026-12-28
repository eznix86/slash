---
description: Let the agent run commands and subagents beside its answer, watch them, and stop them.
---

# Parallel work in a chat

For runs that work in their own process and give your shell back, see [Background tasks](./background-runs).

The agent can start a long command, such as a dev server or a test run, or a [subagent](./subagents), in the background.

```text
› run the dev server and check the login page
```

The call returns at once with a number. The agent does other work or ends its answer. When the command or subagent ends, the conversation gets a message from slash, not from you, and you see one dim line:

```text
● npm test ended · exit 0 · 2m 10s
```

While a run works, the message arrives at its next step. An idle chat starts a new run by itself. What you have typed at `›` stays, and nothing of it is sent. Ends that fall within a third of a second make one message. The agent can list, read and stop what it started: `Listed background work`, `Read the output of npm test`, `Stopped npm test`.

A background command is given without `&`. Processes that it leaves running when it ends are stopped, and the agent hears it. If a run fails before the agent has read a message about an end, the message comes again with the next one. A stop never starts a run.

What you write with `/` during a run that started by itself goes to the agent, except a [word of the chat](./chat#words-of-the-chat), such as `/tasks`. That one stays at `›` for you to send.

## Send a message now

A message that you send with Enter waits for the step of the agent to end. Press Enter again to move every command that runs in front to the background. Ctrl+Enter sends and moves at once.

- The same process goes on. It is not started again. Its timeout still counts.
- Processes that it leaves running when it ends are not stopped, as for a command in front.
- The agent gets the output so far and your message. It gets a message when the command ends, like for any background command.
- Commands that run side by side all move. Commands on a [machine](./machines) move too.
- A subagent and its commands do not move, and neither does another tool. A line says `Your message waits for the current step`.
- With ten commands in the background the command stays in front.
- A follow-up sent with Tab moves nothing.

## Waiting

A single run waits until the work has ended, then the agent finishes its answer:

```text
• Waiting for 1 command (12s) · ctrl+c stops · ctrl+b background
```

Scripts and pipes wait too, without the keys. A command that does not end by itself, such as a dev server, is marked `endless` by the agent. A single run does not wait for it, stops it when the answer is done, and says so. A chat keeps it.

## The activity bar

The last line of the screen counts what works beside you:

```text
2 agents · 1 command · 1 terminal · 3 tasks · 1 waits for you     ↓ open
```

It counts the subagents that run, the background commands and the open [terminals](./terminals) of this conversation, and the [background runs](./background-runs) of this folder that run or wait (of all folders in the global conversation). `waits for you` counts those with an open question. A background subagent that waits for one of the three places counts too, and the list says so. A part that is zero is left out.

After an [update](./installation#update), the line can also say `v0.1.1 ready · next launch`, or `v0.1.1 is out · / update`. In a narrow terminal this note goes first, then `↓ open`.

Press ↓ on an empty `›` line, or during a run when no steering line is open. `/tasks` in a chat opens the same list:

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

Enter on a subagent shows its transcript and follows it, and on a command its log. The run goes on, and what it printed meanwhile is shown when you are back.

Schedules of this chat are listed too, and tasks of all folders. Ended tasks come last, the five newest, and a line counts the others. The keys are [those of `/ tasks`](./background-runs#the-list-of-tasks), except that Esc goes back.

| Key                     | In a subagent transcript or a command log |
| ----------------------- | ----------------------------------------- |
| ↑ ↓, Page Up, Page Down | scroll                                    |
| `g`, `G`                | top, end                                  |
| Ctrl+O                  | show or hide the details                  |
| `x` twice               | stop                                      |
| Esc                     | go back                                   |

While you are scrolled up, new output does not move the page, and the last line counts it: `↓ 12 new lines`. You can only read in these views. A line above the keys says when the answer is ready or a question waits. Ctrl+C and Ctrl+B close the whole list. Press again for their normal effect.

A terminal row [opens the program itself](./terminals#visit-a-terminal). A task row opens as with `/ tasks`, from `›` only.

## When you leave

The work belongs to the process of the conversation.

| What happens                      | Effect                                                                       |
| --------------------------------- | ---------------------------------------------------------------------------- |
| Esc at `›`                        | asks: `Esc again stops 1 command · ctrl+b keeps it`, then stops all of it    |
| Enter on nothing or Ctrl+D at `›` | asks as Esc does, then stops all of it and leaves                            |
| Ctrl+C at `›`                     | stops all of it and leaves at once                                           |
| `/new`, `/s`, `/g`, `/models`     | asks: `Enter again stops 1 command`, then stops it when the chat switches    |
| `/models` with the same model     | stops nothing                                                                |
| Ctrl+B                            | keeps it in a background run, which lasts as long as the work                |
| Ctrl+C in a waiting single run    | stops all of it                                                              |
| Ctrl+C during an answer in a chat | [stops](./working#stop-or-leave-a-run) the command in front, then the answer |
| terminal closed or screen killed  | keeps it in a background run, as Ctrl+B does                                 |
| the process of the agent dies     | commands and terminals end. Subagents go on when the session is opened again |

After the process of the agent was killed, the agent hears with your next message that its commands were interrupted.

## Limits

At most ten commands run in the background in one conversation, and three subagents at once. Further subagents wait. The output of a command is kept in the session folder, the last 32 to 64 KB of it. Subagents cannot start background work.
