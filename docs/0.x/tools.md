---
description: Look up what each tool in an answer row does, and which tools subagents have.
---

# Tools of the agent

You do not call these. The agent does, and each call shows as a row in the answer.

## Files and commands

| Tool    | What it does                          |
| ------- | ------------------------------------- |
| `bash`  | run a command, also in the background |
| `read`  | read a file or an image               |
| `write` | write a file                          |
| `edit`  | change part of a file                 |

These four can work on a [machine](./machines). `bash`, `write`, `edit` and `terminal` can be [asked about](./questions).

## Work

| Tool         | What it does                                                                          |
| ------------ | ------------------------------------------------------------------------------------- |
| `agent`      | hand a task to a [subagent](./subagents)                                              |
| `background` | list, read and stop [work](./background-work) of this conversation                    |
| `terminal`   | use a [terminal](./terminals)                                                         |
| `schedule`   | create, list and remove [schedules](./schedules)                                      |
| `task`       | start, list, read and stop [separate tasks](./background-runs#tasks-the-agent-starts) |
| `ask_user`   | ask you to choose between 2 to 4 answers                                              |

## Memory and lists

| Tool           | What it does                              |
| -------------- | ----------------------------------------- |
| `todos`        | the [todo list](./todos)                  |
| `remember`     | save, change or remove a [note](./memory) |
| `name_session` | [name the session](./sessions#names)      |

## Models

| Tool               | What it does                                                              |
| ------------------ | ------------------------------------------------------------------------- |
| `available_models` | [look up your connected models](./models#models-the-agent-knows) by words |

## Web

| Tool         | What it does                |
| ------------ | --------------------------- |
| `web_search` | [search](./web)             |
| `web_read`   | [read a public page](./web) |

## Machines

| Tool             | What it does                                                                        |
| ---------------- | ----------------------------------------------------------------------------------- |
| `add_machine`    | save a machine, after you confirm                                                   |
| `edit_machine`   | change host, name or start folder, after you confirm                                |
| `remove_machine` | remove a saved machine, after you confirm                                           |
| `change_machine` | switch the [current machine](./current-machine); a saved one only after you confirm |

## Subagents

An `explore` [subagent](./subagents) has `read`, `find`, `grep` and the web tools. It cannot change anything. A `worker` has `bash`, `read`, `write`, `edit`, `available_models` and the web tools.

No subagent has `ask_user`, a terminal, todos, memory, schedules, tasks, background work or subagents of its own.
