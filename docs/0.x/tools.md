---
description: Look up what each tool in an answer row does, and which tools subagents have.
---

# Tools of the agent

The agent works with these tools, and each use shows as a row in the answer. You do not call them.

## Files and commands

| Tool       | What it does                          |
| ---------- | ------------------------------------- |
| `bash`     | run a command, also in the background |
| `read`     | read a file or an image               |
| `write`    | write a file                          |
| `edit`     | change part of a file                 |
| `terminal` | use a [terminal](./terminals)         |

`bash`, `read`, `write` and `edit` can work on a [machine](./machines). `bash`, `write`, `edit` and `terminal` can be [asked about](./questions).

## Work

| Tool         | What it does                                                                          |
| ------------ | ------------------------------------------------------------------------------------- |
| `agent`      | hand a task to a [subagent](./subagents)                                              |
| `background` | list, read and stop [work](./background-work) of this conversation                    |
| `task`       | start, list, read and stop [separate tasks](./background-runs#tasks-the-agent-starts) |
| `schedule`   | create, list and remove [schedules](./schedules)                                      |
| `ask_user`   | ask you to choose between 2 to 4 answers                                              |

## Memory and lists

| Tool           | What it does                              |
| -------------- | ----------------------------------------- |
| `todos`        | the [todo list](./todos)                  |
| `remember`     | save, change or remove a [note](./memory) |
| `name_session` | [name the session](./sessions#names)      |

## Web and models

| Tool               | What it does                                                              |
| ------------------ | ------------------------------------------------------------------------- |
| `web_search`       | [search the web](./web)                                                   |
| `web_read`         | [read a public page](./web)                                               |
| `available_models` | [look up your connected models](./models#models-the-agent-knows) by words |

## Machines

| Tool             | What it does                                                                |
| ---------------- | --------------------------------------------------------------------------- |
| `add_machine`    | save a machine, after you confirm                                           |
| `edit_machine`   | change host, name or start folder, after you confirm                        |
| `remove_machine` | remove a saved machine, after you confirm                                   |
| `change_machine` | switch the [machine](./current-machine); a saved one only after you confirm |

## Subagents

| Subagent  | Tools                                                                 |
| --------- | --------------------------------------------------------------------- |
| `explore` | `read`, `find`, `grep` and the web tools. It cannot change anything   |
| `worker`  | `bash`, `read`, `write`, `edit`, `available_models` and the web tools |

No subagent has `ask_user`, a terminal, todos, memory, schedules, tasks, background work or subagents of its own.
