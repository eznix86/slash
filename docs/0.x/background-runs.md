---
description: Run a prompt in the background, get your shell back, and follow or stop the task with / tasks.
---

# Background tasks

Send a long job to the background and keep your shell:

```bash
/ -b run the slow test suite and fix it
/ tasks
```

slash tells you when it ends, and `/ tasks` shows what it answered. Your current session stays as it is.

## Ways to start one

| Started with                                 | Where it works                                  | What it knows of the conversation |
| -------------------------------------------- | ----------------------------------------------- | --------------------------------- |
| `/ -b <prompt>`                              | usually [its own copy](#its-own-copy)           | nothing                           |
| [Ctrl+B](#send-a-run-to-the-background)      | your folder                                     | all of it                         |
| [the agent](#tasks-the-agent-starts), `task` | the current folder, or one that the agent names | only the prompt the agent writes  |

For a dev server or a command beside a chat, see [parallel work in a chat](./background-work).

<a id="a-job-works-alone"></a>

## A job works alone

A run started with `-b` is called a job. The agent does the whole task without waiting for a go, checks its work and ends with a short report. It still [asks first](./questions) before risky steps, and waits for you.

`b` and `--background` do the same as `-b`. The job goes on when you close the terminal.

<a id="delivery"></a>

## Its own copy

The job works in a copy of your project, so you can go on with your files. When it has finished, slash puts its changes into your folder:

```text
changed  src/auth.ts +3 -1 · test/login.test.ts +8 -2 · in ~/code/app
```

`/ undo` takes back the whole job. See [what a job changes](./job-changes) for conflicts, commits and when there is no copy.

## The list of tasks

`/ tasks` lists the tasks of all folders, running ones first.

| Key                           | Effect                                            |
| ----------------------------- | ------------------------------------------------- |
| ↑ ↓                           | move                                              |
| Enter                         | open a task that runs or waits, or print it       |
| `c`                           | go on with an ended task, as a chat in its folder |
| `x`, Backspace, Delete, twice | stop a running task, or remove an ended one       |
| Esc                           | close                                             |

Removing a task keeps its session, and deletes its copy. If the copy holds changes that did not reach your folder, the list says so before the second press. The newest 50 ended tasks are kept, and every task with such a copy.

Rows marked `└` show what still works under a task. Enter prints one. `x` twice stops it, closes a terminal or removes a schedule.

In a script:

```bash
/ tasks               # number, state, start time, folder, title
/ tasks read 3        # the answer
/ tasks stop 3
```

## An open task

An open task is a chat that shows the conversation and goes on live. You can write to it as usual.

| Key         | Effect                                                                   |
| ----------- | ------------------------------------------------------------------------ |
| Esc, Ctrl+C | [stop](./working#stop-or-leave-a-run) the command in front, then the run |
| Ctrl+B      | leave it running                                                         |
| Esc at `›`  | leave                                                                    |

While it is open, the task is `waiting for you` between runs. It ends when you have left and nothing runs. `/models` does not change its model.

## Send a run to the background

Press Ctrl+B in a run or a chat, or [close the terminal](./working#close-the-terminal) while it works:

```text
Task 3 works in the background: fix the login test
· / tasks to look
```

A running command goes on. Your next prompt starts a new session. To get this one back, open the task and leave it with Esc at `›`.

## When a run ends

The next `/` in your terminal says once which tasks have finished, failed or were interrupted:

```text
Task 3 finished: fix the login test · / tasks
```

You also get a [system notification](./notifications), also when a task waits for your answer.

## Tasks the agent starts

Ask for a separate task, and the agent starts one:

```text
› start a separate task that fixes the login test

● Started task 5: fix the login test
```

- The task gets only the prompt that the agent writes, not your conversation.
- It costs money on its own, and uses your model unless you ask for another.
- The agent can stop only the tasks that its conversation started.
- A conversation has at most five of them running.

`/ tasks` marks such a task with `agent`. These tasks, subagents and scheduled runs cannot start tasks.
