---
description: Run a prompt in the background, get your shell back, and follow or stop the task with / tasks.
---

# Background tasks

A background task, or background run, works in its own process and returns your shell at once. For work that a chat starts beside its answer, such as a dev server, see [Parallel work in a chat](./background-work).

| Started with                                 | Where it works                                  | What it knows of the conversation | How the result comes back            |
| -------------------------------------------- | ----------------------------------------------- | --------------------------------- | ------------------------------------ |
| `/ -b`                                       | usually [its own copy](#its-own-copy)           | nothing, it is a new session      | changes are delivered to your folder |
| [Ctrl+B](#send-a-run-to-the-background)      | your folder                                     | all of it, it is the same run     | changes are made as it works         |
| [the agent](#tasks-the-agent-starts), `task` | the current folder, or one that the agent names | only the prompt the agent writes  | changes are made as it works         |

slash tells you when each one ends, and `/ tasks` shows what it answered.

```bash
/ -b run the slow test suite and fix it
/ tasks
```

`-b`, `--background` and the word `b` do the same. The run uses a new session and leaves the current one alone. It goes on when you close the terminal. It cannot be used with `-i` or `--session`, and takes no `!` command.

## A job works alone

A run started with `-b` is a job. The agent knows that nobody watches. It does the whole task without asking for a go, checks its work with the checks of the project, and ends with a short report. It still [asks first](./questions) where a run would, and when a choice matters much. While you do not have it open, what the [sandbox](./sandbox) blocks does not stop it.

```text
Task 4 works in its own copy of the project: fix the login test
· / tasks to look
```

### Its own copy

The job works in a copy of the project, so you can go on with your files. The project is the git repository around your folder, or else the folder. The copy holds everything, also uncommitted changes and ignored files such as `node_modules` and `.env`. It is in `~/.slash/_copies`, and on macOS and many Linux disks it takes little space. The session, memory, todos and the task belong to your folder, not to the copy.

A job works in your folder itself, and says so, when the folder is your home folder or above it, in the global conversation, without `git`, in a linked worktree or a submodule, and in a project whose `.git` is a link or that holds `~/.slash`. It does the same when the copy cannot be made, and names the reason.

### Delivery

When a run of the job has finished, and no background command or subagent of it still works, slash puts its changes into your folder:

```text
changed  src/auth.ts +3 -1 · test/login.test.ts +8 -2 · in ~/code/app
```

- A file that you changed too is merged.
- When the two cannot be merged, your file stays. The agent gets one message to solve it in its copy. When it cannot, you see `conflict` and the path of the copy. A file that is not text, or deleted by one side, is left to you at once.
- Ignored files and `.git` are never changed. Ignored files that the job made or changed stay in the copy and are named. Files in `node_modules` and in usual build and cache folders are not.
- Changes in a repository inside the project, and files over 5 MB, stay in the copy and are named.
- Commits and stashes of the job go to a branch `slash/task-<number>`, then `-2`, `-3`. New tags of the job come over under their own name. When you have a tag of that name, the task says so and keeps the copy. With a branch named `slash` of your own, the name is `slash-task-<number>`. Your branches do not move. The changed files are also in your folder.
- A linked worktree or submodule inside the project that points outside of the copy gets an empty repository of its own in the copy. A job cannot commit to your repository through it.
- When the delivery stops in the middle, for example on a full disk, the task says that it is not complete. What was written can be undone, and the rest is in the copy.
- [`/ undo`](./undo) takes back the whole job.

A failed or stopped job delivers nothing. Its task says `changes are in <path>`. A copy with nothing left in it is removed when the task ends. A task whose copy still holds something is kept until you remove it.

While a job copies or delivers, you can open it. It says that it is preparing, then opens.

Ctrl+B and tasks that the agent starts work in your folder. So does a task that you go on with `c`.

## The list of tasks

`/ tasks` lists the runs of all folders, running ones first. A task goes by the [name of its session](./sessions#names), or by your message while it has none. When two tasks have the same name, the start of the message follows it.

| Key                           | Effect                                            |
| ----------------------------- | ------------------------------------------------- |
| ↑ ↓                           | move                                              |
| Enter                         | open a task that runs or waits, or print it       |
| `c`                           | go on with an ended task, as a chat in its folder |
| `x`, Backspace, Delete, twice | stop a running task, or remove an ended one       |
| Esc                           | close                                             |

Removing a task keeps its session, and deletes its copy. When the copy holds changes that were not delivered, the list says so before the second press. The newest 50 ended tasks are kept, and all that have such a copy. An ended task prints its last question and everything after it. An interrupted run is resumed before you go on with it. A task that does not respond is printed, not opened.

Rows marked `└` show what still works under a task. Enter prints one. `x` twice stops it, closes a terminal or removes a schedule.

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
- Esc or Ctrl+C [stops](./working#stop-or-leave-a-run) the command in front first, then the run.
- Ctrl+B leaves it running. Closing the terminal does too.
- Esc at `›` leaves.

While the chat is open, the task is `waiting for you` between runs. It ends when you have left and nothing runs. One screen at a time can open a task, and `/models` does not change its model.

A waiting task that an older version of slash started goes on in the current one when you open it, with its schedules. One that still works there, or runs a background command, opens when that is done. Until then you can read and stop it.

## Send a run to the background

Press Ctrl+B in a run or a chat, or [close the terminal](./working#close-the-terminal) while it works. A running shell command goes on. The run gets its task number, and an unsent steering line is kept for it. Its session is no longer current, so your next prompt starts a new one. It becomes current again when you open the task and leave it with Esc at `›`.

```text
Task 3 works in the background: fix the login test
· / tasks to look
you get a notification when it is done
```

The second line comes when `notifications` is on. At the `›` of a chat with nothing running, Ctrl+B only says so.

## When a run ends

The next `/` on a terminal says once which runs have finished, failed or were interrupted, unless you watched them end. It names at most three and counts the rest.

```text
Task 3 finished: fix the login test · / tasks
```

When the [sandbox](./sandbox) blocked something new, a second line says how much, such as `2 blocked by the sandbox · / blocked`.

You also get a system notification, also when a task waits for your answer. Turn `notifications` off in [settings](./settings) when you do not want it.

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
