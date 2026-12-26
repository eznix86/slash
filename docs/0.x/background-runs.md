# Background runs

A background run works in its own process and returns your shell at once.

```bash
/ -b run the slow test suite and fix it
/ tasks
```

`-b`, `--background` and the word `b` do the same. The run uses a new session and leaves the current one alone. It goes on when you close the terminal. It cannot be used with `-i` or `--session`, and takes no `!` command.

## The list of tasks

`/ tasks` lists the runs of all folders, running ones first.

| Key                           | Effect                                            |
| ----------------------------- | ------------------------------------------------- |
| ↑ ↓                           | move                                              |
| Enter                         | open a running task, or print an ended one        |
| `c`                           | go on with an ended task, as a chat in its folder |
| `x`, Backspace, Delete, twice | stop a running task, or remove an ended one       |
| Esc                           | close                                             |

Removing a task keeps its session. The newest 50 ended tasks are kept. An ended task prints its last question and everything after it. An interrupted run is resumed before you go on with it.

In a script:

```bash
/ tasks               # number, state, start time, folder, title
/ tasks read 3        # answer on stdout, the rest on stderr
/ tasks stop 3        # stops and waits until it has ended
```

A run that had already finished is reported as not stopped.

## An open task

An opened task is a chat whose run works in the background process. It shows the conversation, then goes on live.

- Steering, Ctrl+O and Ctrl+T work.
- Ctrl+C stops the run.
- Ctrl+B leaves it running. Closing the terminal does too.
- Esc at `›` leaves.

While the chat is open, the task is `waiting for you` between runs. It ends when you have left and nothing runs. One screen at a time can open a task, and `/models` does not change its model.

A waiting task that an older version of slash started goes on in the current one when you open it, with its schedules. One that still works there, or runs a background command, opens when that is done. Until then you can read and stop it.

## Send a run to the background

Press Ctrl+B in a run or a chat, or [close the terminal](./working#close-the-terminal) while it works. A running shell command goes on. The run gets its task number, and an unsent steering line is kept for it. Its session is no longer current, so your next prompt starts a new one. It becomes current again when you open the task and leave it finished.

```text
Task 3 works in the background: fix the login test · / tasks to look
you get a notification when it is done
```

The second line comes when `notifications` is on. At the `›` of a chat with nothing running, Ctrl+B only says so.

## When a run ends

The next `/` on a terminal says once which runs have finished, failed or were interrupted, unless you watched them end:

```text
Task 3 finished: fix the login test · / tasks
```

You also get a system notification. Turn `notifications` off in [settings](./settings) when you do not want it.

## Tasks the agent starts

Ask for a separate or independent task, and the agent starts one with its `task` tool:

```text
› start a separate task that fixes the login test

● Started task 5: fix the login test
```

- The task sees nothing of your conversation, only the prompt that the agent writes for it.
- It costs money on its own.
- The agent does not wait for it. slash tells you when it ends.
- It works in the current folder, or in a folder that you name, with the model of the conversation unless you ask for another.
- The agent can list and read the tasks of the folder and those that it started. It can stop only the ones its conversation started.
- A conversation has at most five of them running.
- A task that an agent started, a subagent and a scheduled run cannot start tasks.

`/ tasks` marks a task that an agent started with `agent`.
